// ABOUT NEXUS in real Chrome: `scripts/browser-probe --desktop about`.
//
// The page holds the legal notices the GPL asks an interface to show, so it has to be seen whole; and it opens over
// a working station, so it may cover no stop control. jsdom lays nothing out, so both are held here, on the real app
// (probe/realapp.mjs) built as it ships: the license texts exist in the built bundle alone.
//
// On every screen that has a Help menu, at the comfort floor (1366×768) and 1920×1080, and on FT, Phone, RTTY
// and the Logbook at the floor in all nine languages, Help ▸ About Nexus is opened with real clicks, and then:
//   1. nothing of it scrolls: its text is whole in its box, its box in the window, its four buttons on top;
//   2. every stop control that was on top before it opened is on top still, at its centre and a 5 × 3 grid;
//   3. one real click on Stop TX stops once, and closes it.
// On FT: the license and the notices open whole (the text shown is the repository's COPYING, and starts with its
// NOTICE), and a real wheel turn over it scrolls. In the setup wizard, a modal dialog, the same page opens over it,
// its texts scroll, and closing it leaves the wizard. Under the floor (780×438) and at the app's own 150 % it may
// scroll, but 2 and 3 hold and Close is in reach.
//
// The TV page and Stations on this network (components/AboutFoot.tsx), at 1920×1080 and 390 wide: the closed line
// stands in the window, last, over no control; opened, its text is on top of everything; the license opens whole.
//
// Its CONTROLS, at the floor on FT: the box stretched over the window must read as covering Stop TX (2), and its text
// at twice the size as scrolling (1).
//
// ABOUT_ROUTES=rtty,wizard narrows a local run.
// ABOUT_SHOTS=<folder> also writes pictures: FT, Phone and Settings, dark and light, at 1366×768 and 1920×1080.
//
// exit: 0 every row held · 1 a red, or a control that could not fail · 2 a screen never drew
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BELOW_FLOOR, FHD, FLOOR } from './sizes.mjs'
import { pool, sleep, startApp, UI } from './realapp.mjs'

const ROUTES = ['operate', 'chat', 'phone', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs', 'logbook', 'spots', 'settings']
const LANGS = ['de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const SHOTS = process.env.ABOUT_SHOTS
const STUB = `
export async function appVersion(): Promise<any> { return '1.27.0' }
const PROP: any = ${JSON.stringify(JSON.parse(await readFile(join(UI, 'src/remote-web/__fixtures__/navigation-connect.json'), 'utf8')).prop)}
export async function getPropagation(): Promise<any> { return location.pathname.includes('connect-tv') ? PROP : null }
export async function getTvStation(): Promise<any> { return { call: 'KD9TAW', grid: 'EN52' } }
${['getKc2gMuf', 'getSpaceWxScales', 'getXrayNow', 'getAurora', 'getPca', 'getKpForecast', 'getSolarIndices', 'getSolarRegions', 'getBandOutlook', 'getPathRegions', 'getGettingOut', 'getDxpedWindows', 'getOpeningsLog']
    // The TV page with nothing but its first picture: a feed it cannot have is an error there, not an empty answer.
    .map((n) => `export async function ${n}(): Promise<any> { if (location.pathname.includes('connect-tv')) throw new Error('no feed'); return {} }`).join('\n')}
export async function haltTx(): Promise<any> { (globalThis as any).__halts = ((globalThis as any).__halts ?? 0) + 1; return snapshot }
`
/** Nothing of the first run or of an update stands over the screen. */
const SEEN = Object.fromEntries(['nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.osnSeen', 'nexus.shell.zoomResetDone',
  'nexus-layout-offered', 'nexus.firstRunDismissed'].map((k) => [k, '1']))
const APP_TAB = `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes('Nexus itself'))`

/** Every stop control in sight, and whether each is topmost at its centre and a 5 × 3 grid. */
const STOPS = `(() => [...document.querySelectorAll('[data-stop-control]')].filter((b) => b.closest('[hidden]') == null && b.getBoundingClientRect().width > 1).map((b) => {
  const q = b.getBoundingClientRect()
  const pts = [[0.5, 0.5]]
  for (let i = 1; i <= 5; i++) for (let j = 1; j <= 3; j++) pts.push([i / 6, j / 4])
  const own = pts.filter(([x, y]) => { const t = document.elementFromPoint(q.left + q.width * x, q.top + q.height * y); return t && b.contains(t) }).length
  return { name: b.getAttribute('data-stop-control'), top: own === pts.length, x: q.left + q.width / 2, y: q.top + q.height / 2 }
}))()`
const PAGE = `(() => {
  const d = document.querySelector('.about-nexus')
  if (!d) return null
  const body = d.querySelector('.about-body'), q = d.getBoundingClientRect(), b = body.getBoundingClientRect()
  const cut = [...body.querySelectorAll('p, blockquote')].filter((p) => { const r = p.getBoundingClientRect(); return r.bottom > b.bottom + 1 || r.top < b.top - 1 || r.right > b.right + 1 }).length
  const buttons = [...d.querySelectorAll('.about-actions button')].filter((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(t && n.contains(t)) }).map((n) => n.textContent)
  return { box: [q.left, q.top, q.right, q.bottom].map(Math.round), inside: q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight,
    scrolls: body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1, cut, buttons }
})()`

const app = await startApp('about', { stub: STUB, production: true })
let code = 0
const say = (ok, line) => {
  ;(ok ? console.log : console.error)(`about-probe: ${ok ? 'ok ' : 'RED'} ${line}`)
  if (!ok) code ||= 1
}
const click = async (p, x, y) => {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
}
/** A real click at the middle of the element `find` answers. */
const clickOn = async (p, find) => {
  const at = await app.settle(p, `(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`, 40)
  if (!at) throw new Error(`nothing to click: ${find}`)
  await click(p, ...at)
}
/** The Help button of the row: the one whose menu holds Getting started and About. */
const openAbout = async (p) => {
  await clickOn(p, `[...document.querySelectorAll('.theme-chip[aria-haspopup="menu"]')].find((b) => b.title === b.textContent)`)
  // The third item from the end: About, Support, Report.
  await clickOn(p, `[...document.querySelectorAll('[role="menuitem"]')].at(-3)`)
  const page = await app.settle(p, PAGE, 40)
  await sleep(400)
  return page
}
const button = (n) => `document.querySelectorAll('.about-actions button')[${n}]`

async function row(route, size, lang, { floor = true, storage = {}, extra } = {}) {
  const p = await app.openPage(route, size, { ...SEEN, 'nexus.locale': lang, ...storage })
  const tag = `${route} ${size.name} ${lang}${Object.keys(storage).length ? ` ${JSON.stringify(storage)}` : ''}`
  try {
    const drawn = await app.settle(p, `document.querySelector('.shell-row') && !document.querySelector('.ui-dialog') ? document.querySelectorAll('[data-stop-control]').length : null`, 120, 250)
    if (drawn == null) { console.error(`about-probe: ${tag} never drew`); code = 2; return }
    const before = await p.evaluate(STOPS)
    const page = await openAbout(p)
    if (!page) return say(false, `${tag}: About Nexus did not open`)
    const after = await p.evaluate(STOPS)
    const covered = before.filter((s) => s.top && !after.some((a) => a.name === s.name && a.top)).map((s) => s.name)
    say(page.inside && page.buttons.length === 0 && (!floor || (!page.scrolls && page.cut === 0)) && covered.length === 0,
      `${tag}: box ${page.box} scrolls=${page.scrolls} cut=${page.cut} unreachable=[${page.buttons}] stops ${before.filter((s) => s.top).map((s) => s.name)} covered=[${covered}]`)
    if (extra) await extra(p, tag)
    const stop = (await p.evaluate(STOPS)).find((s) => s.name === 'stop-tx' && s.top)
    if (stop) {
      const was = await p.evaluate('globalThis.__halts ?? 0')
      await click(p, stop.x, stop.y)
      await sleep(400)
      const got = await p.evaluate(`({ halts: globalThis.__halts ?? 0, open: !!document.querySelector('.about-nexus') })`)
      say(got.halts === was + 1 && !got.open, `${tag}: one click on Stop TX, halts +${got.halts - was}, About ${got.open ? 'still open' : 'closed'}`)
    }
  } finally { await p.close() }
}

const COPYING = await readFile(join(UI, '..', 'COPYING'), 'utf8')
const NOTICE = await readFile(join(UI, '..', 'NOTICE'), 'utf8')
/** The license and the notices, whole, and scrolled by a real wheel. */
async function texts(p, tag) {
  // Over the wizard, which is modal, Stop TX is under it already.
  const inSight = (await p.evaluate(STOPS)).filter((s) => s.top).map((s) => s.name)
  for (const [n, name, whole] of [[1, 'license', (t) => t === COPYING], [2, 'notices', (t) => t.startsWith(NOTICE)]]) {
    await clickOn(p, button(n))
    const length = await app.settle(p, `document.querySelector('.about-body pre')?.textContent.length ?? null`, 60)
    const text = await p.evaluate(`document.querySelector('.about-body pre')?.textContent ?? ''`)
    const at = await p.evaluate(`(() => { const r = document.querySelector('.about-body').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })()`)
    await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at[0], y: at[1], deltaX: 0, deltaY: 300 })
    await sleep(500)
    const scrolled = await p.evaluate(`document.querySelector('.about-body').scrollTop`)
    const covered = (await p.evaluate(STOPS)).filter((s) => !s.top && inSight.includes(s.name)).map((s) => s.name)
    say(whole(text) && scrolled > 0 && covered.length === 0, `${tag}: ${name} ${length} characters, whole=${whole(text)}, the wheel moved it ${Math.round(scrolled)} px, covered=[${covered}]`)
  }
  await clickOn(p, button(0))
  await app.settle(p, PAGE, 20)
}

async function wizard() {
  const p = await app.openPage('settings', FLOOR, SEEN)
  try {
    await clickOn(p, APP_TAB)
    await clickOn(p, `[...document.querySelectorAll('.settings-panel button')].find((b) => b.textContent === 'Re-run setup…')`)
    const at = await app.settle(p, `document.querySelector('.setup-wizard .wizard-actions > .wizard-skip') ? 1 : null`, 80, 250)
    if (!at) return say(false, 'the setup wizard never opened')
    await clickOn(p, `document.querySelector('.setup-wizard .wizard-actions > .wizard-skip')`)
    const page = await app.settle(p, PAGE, 40)
    say(page && page.inside && !page.scrolls && page.cut === 0 && page.buttons.length === 0, `setup wizard ${FLOOR.name}: ${JSON.stringify(page)}`)
    await texts(p, 'setup wizard')
    await clickOn(p, button(3))
    await sleep(400)
    const left = await p.evaluate(`[!!document.querySelector('.about-nexus'), !!document.querySelector('.setup-wizard')]`)
    say(!left[0] && left[1], `setup wizard: after Close, About ${left[0] ? 'open' : 'closed'}, the wizard ${left[1] ? 'open' : 'closed'}`)
  } finally { await p.close() }
}

/** The two pages served outside the app's own window. */
async function served(file, size) {
  const p = await app.openPage('operate', size, SEEN)
  const tag = `${file} ${size.name}`
  const foot = `document.querySelector('.about-foot, .remote-site-about')`
  try {
    await p.call('Page.navigate', { url: `${app.origin}/${file}` })
    const closed = await app.settle(p, `(() => { const f = ${foot}; if (!f || !document.querySelector('.connect .map-layers, .lan-advanced')) return null
      const q = f.getBoundingClientRect(), t = document.elementFromPoint(q.left + 20, q.top + q.height / 2)
      return { shut: !f.open, inside: q.left >= 0 && q.bottom <= innerHeight + 1, top: f.contains(t), over: [...document.querySelectorAll('button, select, input, summary')].filter((e) => !f.contains(e)).map((e) => [e, e.getBoundingClientRect()])
        .filter(([, r]) => r.width > 0 && r.top < innerHeight && r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top && r.bottom <= innerHeight).map(([e]) => e.textContent) } })()`, 60)
    if (!closed) return say(false, `${tag}: no About Nexus, or the page never drew`)
    say(closed.shut && closed.inside && closed.top && closed.over.length === 0, `${tag}: ${JSON.stringify(closed)}`)
    await clickOn(p, `${foot}.querySelector('summary')`)
    const under = await app.settle(p, `(() => { const f = ${foot}, text = f.querySelector('.about-foot-text'); if (!f.open) return null
      const q = text.getBoundingClientRect(), hid = []
      for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) { const x = q.left + q.width * i / 12, y = q.top + q.height * j / 12; const t = document.elementFromPoint(x, y); if (y < innerHeight && !text.contains(t)) hid.push(t?.className ?? '') }
      return hid })()`, 40)
    say(under?.length === 0, `${tag}: opened, its text is under [${[...new Set(under ?? ['nothing: it did not open'])]}]`)
    await p.evaluate(`${foot}.querySelector('.about-foot-text summary').scrollIntoView({ block: 'center' })`)
    await clickOn(p, `${foot}.querySelector('.about-foot-text summary')`)
    await app.settle(p, `${foot}.querySelector('pre')?.textContent.length ?? null`, 60)
    say(await p.evaluate(`${foot}.querySelector('pre')?.textContent`) === COPYING, `${tag}: the license, whole`)
    if (file !== 'connect-tv.html') return
    await clickOn(p, `${foot}.querySelector('summary')`)
    await clickOn(p, `[...document.querySelectorAll('.connect button')].find((b) => b.textContent.trim() === 'Full screen')`)
    say(await app.settle(p, `document.querySelector('.map-full') ? ${foot}.getBoundingClientRect().width : null`, 40) === 0, `${tag}: not drawn over the full-screen map`)
  } finally { await p.close() }
}

async function controls() {
  const p = await app.openPage('operate', FLOOR, SEEN)
  try {
    await app.settle(p, `document.querySelector('[data-stop-control]') ? 1 : null`, 120, 250)
    await openAbout(p)
    const planted = async (css, read) => {
      await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'plant'; s.textContent = ${JSON.stringify(css)}; document.head.append(s) })()`)
      await sleep(400)
      const got = await p.evaluate(read)
      await p.evaluate(`document.getElementById('plant').remove()`)
      await sleep(400)
      return got
    }
    const stops = await planted('.about-room { left: 0 !important; top: 0 !important; width: 100% !important; height: 100% !important } .about-nexus { width: 100% !important; height: 100% !important }', STOPS)
    say(stops.some((s) => !s.top), `CONTROL, the box over the window: covered=[${stops.filter((s) => !s.top).map((s) => s.name)}]`)
    const page = await planted('.legal-notices { font-size: 26px !important }', PAGE)
    say(page.scrolls, `CONTROL, the text at twice the size: scrolls=${page.scrolls}`)
  } finally { await p.close() }
}

async function shots() {
  await mkdir(SHOTS, { recursive: true })
  for (const theme of ['dark', 'light']) for (const size of [FLOOR, FHD]) for (const route of ['operate', 'phone', 'settings']) {
    const p = await app.openPage(route, size, { ...SEEN, 'tempo-theme': theme })
    const shot = async (name) => writeFile(join(SHOTS, `${name}-${theme}-${size.w}x${size.h}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    try {
      await app.settle(p, `document.querySelector('.shell-row') ? 1 : null`, 120, 250)
      if (route === 'settings') {
        await clickOn(p, APP_TAB)
        await app.settle(p, `(() => { const s = document.getElementById('settings-about-nexus'); s?.scrollIntoView({ block: 'center' }); return s ? 1 : null })()`, 40)
        await shot('settings-row')
        continue
      }
      await openAbout(p)
      await shot(`about-${route}`)
      if (route === 'operate') {
        await clickOn(p, button(1))
        await app.settle(p, `document.querySelector('.about-body pre') ? 1 : null`, 60)
        await shot('license')
        await clickOn(p, button(2))
        await app.settle(p, `document.querySelector('.about-body pre') ? 1 : null`, 60)
        await shot('notices')
      }
    } finally { await p.close() }
  }
}

try {
  const only = process.env.ABOUT_ROUTES?.split(',')
  const on = (route) => !only || only.includes(route)
  const jobs = [
    ...ROUTES.filter(on).flatMap((route) => [FLOOR, FHD].map((size) => () => row(route, size, 'en', route === 'operate' && size === FLOOR ? { extra: texts } : {}))),
    ...LANGS.flatMap((lang) => ['operate', 'phone', 'rtty', 'logbook'].filter(on).map((route) => () => row(route, FLOOR, lang))),
    ...['operate', 'phone', 'logbook'].filter(on).map((route) => () => row(route, BELOW_FLOOR, 'en', { floor: false })),
    ...['operate', 'phone'].filter(on).map((route) => () => row(route, FHD, 'en', { floor: false, storage: { 'nexus-ui-scale-mode': '150' } })),
    ...(on('wizard') ? [wizard] : []),
    ...['connect-tv.html', 'lan.html'].filter(on).flatMap((file) => [FHD, { name: '390', w: 390, h: 844, scale: 1 }].map((size) => () => served(file, size))),
    controls,
  ]
  await pool(jobs, 3)
  if (SHOTS) await shots()
  console.log(`about-probe: ${code === 0 ? 'PASS' : `exit ${code}`}`)
  process.exitCode = code
} finally {
  await app.stop()
}
