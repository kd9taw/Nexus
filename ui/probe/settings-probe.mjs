// Settings in real Chrome: `scripts/browser-probe --desktop settings`.
//
// THE PROMISE (the redesign's Settings step: twenty-four tabs, every deep link lands, a gear on every screen):
//   1. EVERY SECTION IS REACHABLE. Each section of the registry (src/settings/registry.ts), picked from the panel's
//      own search, ends with the panel on the tab the registry names and the section's anchor in view in the
//      panel's scroller, a disclosure on the way opened. The few sections drawn only in a state the probe's stub
//      cannot be in (CONDITIONAL below) are listed, not passed.
//   2. EVERY GEAR LANDS. On every screen with a second row, the gear (shell/ShellBars `Gear`, src/settings/gear.ts)
//      names where it goes and a click opens Settings there: the section in view on its tab, or the first tab for
//      a screen with no section of its own. Not drawn on Settings or on Conditions (no second row).
//   3. NOTHING SCROLLS SIDEWAYS. On every tab at 1366×768, 1920×1080 and 3440×1440, the panel's scroller and the
//      tab rail are no wider than their boxes.
//   5. THE GEAR IS THE ROW'S LAST FOLD. With room, it is a button in the row; where the row's line is full it is the
//      Help menu's first item and putting it back would overflow the row (it never folds for nothing); either way
//      the row's height and Stop TX's place are what they are with the gear taken out (it never pushes the
//      transmit buttons down): on the Logbook at 1920×1080 in English (room), and on Field Day and POTA at
//      1366×768 175 % in Russian, where the transmit row is at its tightest.
//   4. THE TABS FIT IN EVERY LANGUAGE. At 1366×768, in all nine languages, the list of pages never scrolls sideways, and at
//      every size, on every page, no page is scrolled away: its row is in sight, or a fold's line in sight names it, also
//      with Modes opened by hand; End and Home open the last page and the first in its sight. No page's name is
//      cut: one too long for the column takes a second line. Its control: a name held to 1 px must read as cut.
//   6. NO PAGE SCROLLS FURTHER THAN IT DID when the 23 pages first stood: each page's scroll length in screens at the
//      three sizes is held to probe/settings-baseline.json, 0.05 of a screen allowed for rounding, and a page the
//      record does not name is a red. It also RECORDS today's lengths (`SETTINGS_PROBE_OUT`, JSON).
//   7. NO OPEN SPOTTING NETWORK SWITCH WITHOUT WHAT IT SENDS. On Spots and alerts, from the floor up, as it ships and in use,
//      and in German and Russian: every point of what is sent is in one column, and every switch of the section is
//      under the last of them in that same column, never at the head of the next one with the points left behind. Its
//      control: the switches pushed a page to the right must be seen at 1920×1080.
//   8. EVERY "?" CAN BE PRESSED. At 1366×768 in English and German and at 390×844, on every tab: each help button is at least 24×24
//      px, is what a press at its middle meets, and stands on none of its setting's own controls; the first one of the
//      tab shows its help when pressed. "Always show help" can be pressed there and in a 390 px wide window, and with
//      it on no "?" and no shut help is left. Its control: a "?" with something laid over it must be seen.
//   9. MY STATION, THE FRONT PAGE. At the floor, at 1920×1080 and at 390×844, in English, German and Russian, and with Larger
//      text: the five parts, the six other checks and every fault's button are what a press at their middle meets, no words
//      run out of their box, and the four lights are four shapes, not one shape in four colours. A press on each part
//      lands on its page with the line in view and the keys on it. Its control: a part with something laid over it.
//  10. WHAT WAITS IS SAID AND CAN BE PRESSED. At 1366×768 in English, German and Russian and at 390×844, with a radio
//      connection, a sound device and a transmit safety value changed: the bar stands under the cards inside the window,
//      each of its buttons and of the safety row's is what a press at its middle meets, the cards keep 200 px and
//      nothing goes further sideways than before the change. Its control: a sheet laid over the bar must be seen. Pressed with
//      Enter, Keep and Save leave the keyboard in the limit's box and Apply on the bar's line, which says what became of it.
//  11. ON A PHONE THE LIST WAITS BEHIND "ALL SETTINGS". At 390×844 in English, German and Russian, and with Larger text: the page
//      has the whole width, the button is what a press at its middle meets; pressed, the list takes the page's place where every
//      row and the foot can be scrolled to and pressed, and the page picked is there again, the list gone. Its control: a sheet over the button.
//  12. WHAT WAS CHANGED IS MARKED. In both themes: a changed setting's dot is drawn, stands clear against what is behind it (3:1)
//      and by the name of its setting; "What I changed" at the list's foot can be pressed at the floor and at 390×844, counts
//      it, and each "Put back" there is what a press at its middle meets. Its control: the dot made the colour of the page.
//  13. THE MARK OF WHAT WAITS AND THE SEARCH'S ANSWERS ARE WHOLE. In all nine languages, at 1366×768 and at 390×844, in the three
//      text sizes, with changes waiting on pages of three groups: no mark is cut or pushed out of the list of pages, the list
//      goes no way sideways, and every answer of the search stands inside the window. Its controls: a mark pushed right and a
//      list of answers moved right must be seen.
//  14. EVERY CARD IS IN ONE PIECE, AND WHAT IS PRESSED STAYS WHERE IT IS (probe/settings-cards.mjs). On every page at the
//      three sizes, with the help shut (English, French) and open (German): no card stands in two columns and its "?" stands
//      in it. At the first two in English every "?" and Radio's split choice is pressed: nothing pressed leaves its
//      place, no card is split by it. Its controls: the rules that hold a card whole taken away, and the page pushed
//      down at every press, must be seen, and every card made to open a column must read as off the page.
//      No card stands off the page either: not in two windows a third of a pixel too narrow for another column, nor on any
//      page a quarter of one under each such width or narrowed past it after a press.
//      And every page comes to rest: in windows where a scrollbar would take the width of a column, at the heights where
//      that column decides whether the page needs one, no page changes its width or its columns in a second. Its control:
//      the scrollbar let come and go must be seen. All of it is asked of WebKitGTK too, which tore cards where Chrome did
//      not, by `scripts/webkit-probe`.
//
//  15. A SOUND FILE AND THE VOICE SAY WHAT THEY PLAY WHERE A STATION IS DRIVEN FROM. There both are the standard tone, and
//      under each menu of Alert sounds that is set to one a line says so. At 1366×768 in all nine languages, and with
//      Larger text: the line stands whole in its card and in the window, right under its menu, with nothing over it. Its
//      control: the line held to 80 px on one row must read as cut.
//
//  16. CHOOSING A SOUND FILE OR THE VOICE SHOWS ITS WARNING WHERE THE OPERATOR LOOKS. The page saves at once, so the long
//      text on when a sound goes on the air must be in view as the choice is made. At 1366×768, in English, German and
//      Russian, normal and Larger, each menu of Alert sounds in the middle of the view and set by a real key: the menu does
//      not move, and the text starts right under it with its first line in view and nothing over it. Its control: the text
//      put at the head of the section as well must read as a menu that moved.
//
//  17. A MINUS TYPED IN THE ROTATOR'S NUMBERS STAYS. With real keys at 1920×1080: -1.5 in each calibration box and 0.5 in each
//      tolerance box are saved as typed, and a lone "-" is not saved. Its control: a box that turns empty into 0 while it is
//      typed in must be seen to lose the minus.
//
//  18. MY STATION POWER WITH NO STATION POWER SAYS WHAT IS LOGGED, AND MOVES NOTHING. At 1366×768 in all nine languages, with
//      Larger text too, and at 1920×1080 in English: My Station power picked with real keys shows one line right under the
//      list, whole, in view and with nothing over it; picked or not, every card and control stays where it is on the page.
//      Its controls: the line held to 80 px must read as cut, and the line taken out of the page as a page that moved.
//
// THE CONTROL, run every time: a planted 4000 px element in the scroller must read as a sideways scroll, and a
// search for a section must be able to fail (a label nobody has finds no hit); if either cannot fail the probe says
// so instead of passing.
//
// exit: 0 the promise holds · 1 a red, or a control that could not fail · 2 a screen never drew
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp, sleep } from './realapp.mjs'
import { CROWD, HAIR, LOOSEN, NARROW, SPLIT, TIGHTEN, atRest, pressAll } from './settings-cards.mjs'
import { BELOW_FLOOR, FHD, FLOOR, MID, QHD, UWQHD, at } from './sizes.mjs'

const SIZES = [FLOOR, FHD, UWQHD]
const PIN = { 'nexus-ui-scale-mode': '100' }
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
/** Sections drawn only in a state the stub is not in, with why. Listed by the probe, never passed silently. */
const CONDITIONAL = {
  'this-computer': 'drawn only while this computer drives a station over the network',
  windows: 'drawn only in the desktop app, which has windows of its own to reopen',
}

let code = 0
const red = (msg) => { console.error(`settings-probe: RED ${msg}`); code = code || 1 }
const never = (msg) => { console.error(`settings-probe: ${msg}`); code = 2 }

const BASELINE = JSON.parse(await readFile(new URL('./settings-baseline.json', import.meta.url), 'utf8'))
// The station's Open Spotting Network settings as the page's storage says (`probe.osn`, JSON); else the stub's own.
const app = await startApp('settings', {
  stub: `// Driving a station, when the page's storage says so.
export function isTauri(): boolean { return !!localStorage.getItem('probe.driving') }
export async function clientStatus(): Promise<any> { return localStorage.getItem('probe.driving') ? { station: 'shack', phase: 'live', reason: null } : null }
// Two sound cards, so a sound device can be changed.
export async function getAudioDevices(): Promise<any> { const d = (name: string) => ({ name, label: name }); const two = ['USB Audio CODEC', 'Second sound card'].map(d); return { input: two, output: two } }
export async function getSettings(): Promise<any> { const osn = localStorage.getItem('probe.osn'), own = localStorage.getItem('probe.settings'); return { ...settingsFixture, ...(osn && { osn: JSON.parse(osn) }), ...(own && JSON.parse(own)), ...(localStorage.getItem('probe.tworadios') && { activeRadio: 0, radios: [0, 1].map((id) => ({ ...settingsFixture, id, name: 'Radio ' + id, bands: [] })), routingRules: [] }) } }
// The contest rules of last year and no check in the last seven days, whatever today is: the page with its
// "check for updates" reminder, which it draws by the calendar and is longest with.
export async function getFdRulesStatus(): Promise<any> { return { rulesYear: new Date().getUTCFullYear() - 1, activeGenerated: '2026-05-01', installedGenerated: '2026-05-01', fetchedAt: 1795000000, keyed: true, autoCheck: true } }
// The automatic log copy with everything it can say: on, a long folder, a failed copy, a kept one, a missing one and refused contacts.
const LOG_COPY = 'C:\\\\Users\\\\Operator\\\\OneDrive\\\\Documents\\\\Amateur radio\\\\Automatic_log_copies_of_the_station_in_the_shack'
export async function getLogCopy(): Promise<any> { return { on: true, folder: LOG_COPY, last: { at: 1787000000, contacts: 12345, path: LOG_COPY + '\\\\Nexus log W9XYZ 3f9a1c.adi' }, failed: { at: 1787000600, why: 'folderGone', detail: '' }, kept: { at: 1786000000, had: 12345, has: 3, path: LOG_COPY + '\\\\Nexus log W9XYZ 3f9a1c kept 2026-08-06 0706.adi' }, missing: { at: 1786500000, path: LOG_COPY + '\\\\Nexus log W9XYZ 3f9a1c.adi' }, held: 2 } }`,
})
const reg = await app.server.ssrLoadModule('/src/settings/registry.ts')
const gear = await app.server.ssrLoadModule('/src/settings/gear.ts')
const features = await app.server.ssrLoadModule('/src/features/registry.ts')
const tabLabel = (id) => reg.SETTINGS_TABS.find((t) => t.id === id)?.label

// Pages of the list the operator is not told of: a row out of the list's box or covered, or in a shut fold whose own line
// is out of sight or does not name the page.
const UNSEEN = `(() => { const rail = document.querySelector('.settings-tabs'), r = rail.getBoundingClientRect()
  const inSight = (el) => { const q = el.getBoundingClientRect(); const e = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)
    return q.height > 0 && q.top >= r.top - 1 && q.bottom <= r.bottom + 1 && !!e && el.contains(e) }
  return [...rail.querySelectorAll('[role=tab]')].filter((t) => { const name = t.querySelector('.settings-tab-name').textContent, rows = t.closest('.settings-tabrows')
    if (!rows.hidden) return !inSight(t)
    const line = rows.parentElement.querySelector('.settings-tabfold')
    return !line || !inSight(line) || !line.title.split(', ').includes(name) }).map((t) => t.textContent.trim()) })()`
const DRAWN = `document.querySelector('.settings-tabs') && document.querySelectorAll('.settings-tabs [role=tab]').length`
async function openSettings(size, storage = {}) {
  const p = await app.openPage('settings', size, { ...PIN, ...storage })
  if (!(await app.settle(p, DRAWN, 80, 300))) { never(`Settings never drew at ${size.w}×${size.h}`); return null }
  await sleep(800)
  return p
}

/** Where the panel is: its active tab, and whether section `id`'s anchor is in view in the scroller (and open). */
const WHERE = (id) => `(() => {
  const tab = document.querySelector('.settings-tabs [role=tab][aria-selected="true"]')?.textContent.trim() ?? null
  const el = document.getElementById('settings-' + ${JSON.stringify(id)})
  // In view where it is drawn: the cards' scroller, or the status column (Connections, from lg).
  const sc = el?.closest('.settings-status') ?? document.querySelector('.settings-scroll')
  if (!el || !sc) return { tab, found: !!el, inView: false, open: null }
  const a = el.getBoundingClientRect(), b = sc.getBoundingClientRect()
  const toggle = el.querySelector(':scope > .settings-group-toggle')
  return { tab, found: true, inView: a.top >= b.top - 2 && a.top < b.bottom - 8, open: toggle ? toggle.getAttribute('aria-expanded') === 'true' : null }
})()`

const record = { sizes: {}, conditional: {}, gear: {} }
try {
  try { await fetch(app.origin + '/src/main.tsx') } catch {}

  // ── 1. every section, through the panel's search ──────────────────────────────────────────────
  {
    // With two radios: the rules between them are drawn only then.
    const p = await openSettings(FHD, { 'probe.tworadios': '1' })
    if (p) {
      const pick = (label) => p.evaluate(`(async () => {
        const box = document.querySelector('.settings-search-input')
        if (!box) return 'no search box'
        box.focus()
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        set.call(box, ${JSON.stringify(label)}); box.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 250))
        const hit = [...document.querySelectorAll('.settings-search-hit')].find((h) => h.querySelector('.settings-search-hit-label')?.textContent.trim() === ${JSON.stringify(label)})
        if (!hit) return 'no hit'
        // The hit chooses on pointerdown (before the outside-click handler closes the list), as a real press does.
        hit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
        return 'ok'
      })()`)
      // The control: a label nobody has finds no hit, so "no hit" below can be told from a broken search.
      if ((await pick('Zzqx no such setting')) !== 'no hit') red('control: a search for a label nobody has did not come back empty, so a missing section could not be seen')
      for (const s of reg.SETTINGS_SECTIONS) {
        const got = await pick(s.label)
        // The panel scrolls to the section once its tab has drawn, smoothly: read until it is in view, up to 3 s.
        let w = null
        for (let i = 0; i < 12; i++) {
          await sleep(250)
          w = await p.evaluate(WHERE(s.id))
          if (w.found && w.inView && (!s.advanced || w.open === true)) break
        }
        const want = tabLabel(s.tab)
        if (CONDITIONAL[s.id] && !w.found) { record.conditional[s.id] = CONDITIONAL[s.id]; continue }
        if (got !== 'ok') { red(`${s.id}: the search for "${s.label}" found ${got}`); continue }
        if (w.tab !== want) red(`${s.id}: landed on the ${w.tab} tab, the registry names ${want}`)
        else if (!w.found || !w.inView) red(`${s.id}: on ${want}, its anchor is ${w.found ? 'out of view' : 'not drawn'}`)
        else if (s.advanced && w.open !== true) red(`${s.id}: its disclosure was not opened on the way`)
      }
      await p.close()
    }
  }

  // ── 2. the gear on every screen ───────────────────────────────────────────────────────────────
  for (const f of features.sectionFeatures()) {
    const view = f.id
    const p = await app.openPage(view, FHD, PIN)
    if (!(await app.settle(p, `document.querySelector('header.shell-bar') ? 1 : null`, 80, 300))) { never(`${view} never drew`); await p.close(); continue }
    await sleep(1000)
    const g = await p.evaluate(`(() => { const b = document.querySelector('.shell-gear'); if (!b) return null
      const tools = b.closest('.shell-tools'); return { label: b.getAttribute('aria-label'), first: tools?.firstElementChild === b, inTx: !!b.closest('.op-controls, [data-stop-control]') } })()`)
    const noRow = view === 'settings' || view === 'connect'
    if (noRow) { if (g) red(`${view}: a gear is drawn where none belongs`); await p.close(); continue }
    if (!g) { red(`${view}: no gear in the second row`); await p.close(); continue }
    // The stub's FT tier is FT8 (probe/waterfalls-api.ts): the operate screen's gear lands on FT8 and FT4.
    const home = gear.settingsHomeFor(view, 'FT8')
    if (g.label !== gear.gearLabel(home)) red(`${view}: the gear reads "${g.label}", it goes to ${home ?? 'Settings'} ("${gear.gearLabel(home)}")`)
    if (!g.first || g.inTx) red(`${view}: the gear is not first in the screen tools, or sits in the transmit cluster`)
    await p.evaluate(`document.querySelector('.shell-gear').click(); 1`)
    await app.settle(p, DRAWN, 40, 300)
    await sleep(900)
    const w = await p.evaluate(WHERE(home ?? 'home-chain'))
    const want = home ? tabLabel(reg.resolveTarget(home).tab) : tabLabel('home')
    record.gear[view] = { label: g.label, landed: w.tab, section: home }
    const crash = await p.evaluate(`document.querySelector('.view-crash')?.textContent.slice(0, 200) ?? null`)
    if (crash) red(`${view}: the gear opened Settings and it crashed: ${crash}`)
    else if (w.tab !== want) red(`${view}: the gear opened the ${w.tab} tab, it names ${want}`)
    else if (home && (!w.found || !w.inView)) red(`${view}: the gear opened ${want}, but ${home} is ${w.found ? 'out of view' : 'not drawn'}`)
    await p.close()
  }

  // ── 5. the gear is the row's last fold ────────────────────────────────────────────────────────
  for (const [view, size, locale, folds] of [['logbook', FHD, 'en', false], ['fieldDay', BELOW_FLOOR, 'ru', true], ['pota', BELOW_FLOOR, 'ru', true]]) {
    const p = await app.openPage(view, size, { ...PIN, 'nexus.locale': locale })
    if (!(await app.settle(p, `document.querySelector('.shell-row') ? 1 : null`, 80, 300))) { never(`${view} never drew`); await p.close(); continue }
    await sleep(1500)
    const m = await p.evaluate(`(() => { const row = document.querySelector('.shell-row'), gear = row.querySelector('.shell-gear')
      const lines = new Set([...row.children].filter((c) => c.getBoundingClientRect().width > 0).map((c) => Math.round(c.getBoundingClientRect().top))).size
      const stop = [...document.querySelectorAll('[data-stop-control]')][0]?.getBoundingClientRect()
      return { inRow: !!gear, fit: row.getAttribute('data-fit'), spare: row.clientWidth - row.scrollWidth, height: Math.round(row.getBoundingClientRect().height), lines, stopTop: stop ? Math.round(stop.top) : null } })()`)
    const where = `${view} at ${size.name} in ${locale}`
    if (!folds && !m.inRow) red(`${where}: the gear left the row although it has room (fit ${m.fit})`)
    if (folds && m.inRow) red(`${where}: the gear is in a row that is at its tightest (fit ${m.fit}, ${m.height} px)`)
    // The gear never moves the transmit buttons: with the gear taken out of the page, the row keeps its
    // height and Stop TX its place. (Below the floor the row may wrap with or without the gear; that is
    // the size's own, best effort, and not the gear's.)
    const without = await p.evaluate(`(async () => { const s = document.createElement('style'); s.id = '__nogear'; s.textContent = '.shell-gear{display:none!important}'; document.head.appendChild(s)
      await new Promise((r) => setTimeout(r, 600)); const row = document.querySelector('.shell-row')
      const stop = [...document.querySelectorAll('[data-stop-control]')][0]?.getBoundingClientRect()
      const out = { height: Math.round(row.getBoundingClientRect().height), stopTop: stop ? Math.round(stop.top) : null }; s.remove(); return out })()`)
    if (without.height !== m.height || without.stopTop !== m.stopTop)
      red(`${where}: the gear moves the row: ${m.height} px tall with Stop TX at ${m.stopTop}, ${without.height} px and ${without.stopTop} without it`)
    if (!m.inRow) {
      // Folded: Help's first item names the screen's settings, and the row has no room for the 30 px button back.
      const first = await p.evaluate(`(async () => { const help = document.querySelector('.shell-tools [aria-haspopup="menu"]')
        help.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); await new Promise((r) => setTimeout(r, 400))
        const item = document.querySelector('[role=menuitem]')?.textContent.trim() ?? null
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return item })()`)
      if (!first || first === 'null') red(`${where}: the gear folded but Help's first item is missing`)
      if (m.spare >= 38) red(`${where}: the gear folded with ${m.spare} px to spare, room enough for it`)
    }
    record.gear[`fold ${where}`] = m
    await p.close()
  }

  // ── 3. no sideways scroll on any tab, and each tab's length in screens ───────────────────────
  for (const size of SIZES) {
    const key = `${size.w}x${size.h}`
    const p = await openSettings(size)
    if (!p) continue
    record.sizes[key] = {}
    const tabs = await p.evaluate(`[...document.querySelectorAll('.settings-tabs [role=tab]')].map((b) => b.textContent.trim())`)
    if (size === SIZES[0]) {
      // The control: a planted 4000 px block must read as a sideways scroll.
      const planted = await p.evaluate(`(() => { const sc = document.querySelector('.settings-scroll'); const d = document.createElement('div')
        d.style.cssText = 'width:4000px;height:4px'; sc.appendChild(d); const wide = sc.scrollWidth > sc.clientWidth + 1; d.remove(); return wide })()`)
      if (!planted) red('control: a planted 4000 px block did not read as a sideways scroll, so none could be seen')
    }
    for (let i = 0; i < tabs.length; i++) {
      await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click(); 1`)
      await sleep(700)
      const m = await p.evaluate(`(() => { const sc = document.querySelector('.settings-scroll'), rail = document.querySelector('.settings-tabs')
        return { sideways: sc.scrollWidth - sc.clientWidth, railSideways: rail.scrollWidth - rail.clientWidth, railDown: rail.scrollHeight - rail.clientHeight, screens: Math.round(100 * sc.scrollHeight / sc.clientHeight) / 100 } })()`)
      record.sizes[key][tabs[i]] = m.screens
      if (tabs[i] === tabLabel('contesting') && !(await p.evaluate(`document.querySelector('.settings-scroll').textContent.includes('Rules data is from')`)))
        red(`${key} ${tabs[i]}: no reminder to check the contest rules, so the page is measured without it`)
      const was = BASELINE.screens[key]?.[tabs[i]]
      if (was === undefined) red(`${key} ${tabs[i]}: not in probe/settings-baseline.json, so its length is held to nothing`)
      else if (m.screens > was + 0.05) red(`${key} ${tabs[i]}: scrolls ${m.screens} screens, ${was} when recorded`)
      if (m.sideways > 1) red(`${key} ${tabs[i]}: the panel scrolls sideways by ${m.sideways} px`)
      if (m.railDown > 1) red(`${key} ${tabs[i]}: the list of pages scrolls ${m.railDown} px down`)
      const unseen = await p.evaluate(UNSEEN)
      if (unseen.length) red(`${key} ${tabs[i]}: neither in sight nor named by a fold: ${unseen.join(', ')}`)
      if (m.railSideways > 1) red(`${key} ${tabs[i]}: the tab rail scrolls sideways by ${m.railSideways} px`)
    }
    await p.close()
  }

  // ── 14. every card in one piece, what is pressed stays where it is, and every page comes to rest ──
  await atRest(async ([w, h], scale) => {
    const p = await openSettings(at(w, h, 100), { 'nexus-ui-scale-mode': scale })
    if (!p) throw new Error(`Settings never drew at ${w}×${h}, scale ${scale}`)
    return { ask: async (js) => JSON.parse(await p.evaluate(js)), resize: ([w, h]) => p.resize(at(w, h, 100)), close: p.close }
  }, red)

  let narrowed = 0
  for (const size of SIZES) for (const [locale, help] of [['en', 'off'], ['fr', 'off'], ['de', 'on']]) {
    const where = `${size.name} in ${locale}, help ${help === 'on' ? 'open' : 'shut'}`
    const p = await openSettings(size, { 'nexus.locale': locale, 'nexus.settings.helpAlways': help })
    if (!p) continue
    const ask = async (js) => JSON.parse(await p.evaluate(js))
    for (let i = 0; i < reg.SETTINGS_TABS.length; i++) {
      const m = await ask(SPLIT(i))
      if (!m.cards) never(`${where}: ${reg.SETTINGS_TABS[i].label} drew no card`)
      if (m.split.length) red(`${where}, ${m.page}: split over two columns: ${m.split.join(', ')}`)
      if (m.outside.length) red(`${where}, ${m.page}: off the page: ${m.outside.join(', ')}`)
      if (m.stray.length) red(`${where}, ${m.page}: the "?" stands away from its card: ${m.stray.join(', ')}`)
      if (help === 'off' && locale === 'en') {
        const n = await ask(NARROW)
        narrowed += n.tried
        if (n.wrong.length) red(`${where}, ${m.page}: ${n.wrong.join('; ')}`)
      }
      if (locale !== 'en' || size === UWQHD) continue
      const q = await pressAll(ask)
      if (q.split.length) red(`${where}, ${m.page}: split over two columns by a press: ${q.split.join(', ')}`)
      if (q.moved.length) red(`${where}, ${m.page}: left its place when pressed: ${q.moved.join('; ')}`)
    }
    if (size === FLOOR && locale === 'fr') {
      await p.evaluate(LOOSEN)
      if (!(await ask(SPLIT(2))).split.length) red('control: with the rules taken away no card of Radio read as split, so none could be seen')
      await p.evaluate(TIGHTEN)
      await p.evaluate(CROWD)
      if (!(await ask(SPLIT(5))).outside.length) red('control: with every card at the head of a column none of FT8 read as off the page, so none could be seen')
      await p.evaluate(TIGHTEN)
      if (!(await pressAll(ask, true)).moved.length) red('control: with the page pushed down at every press nothing read as moved, so nothing could be seen to')
    }
    await p.close()
  }

  if (!narrowed) never('no page was narrowed past a column')
  for (const [w, scale] of HAIR) {
    const p = await openSettings(at(w, 1000, 100), { 'nexus-ui-scale-mode': scale })
    if (!p) continue
    for (let i = 0; i < reg.SETTINGS_TABS.length; i++) {
      const m = JSON.parse(await p.evaluate(SPLIT(i)))
      if (m.split.length + m.outside.length) red(`${w} px wide at scale ${scale}, ${m.page}: split or off the page: ${[...m.split, ...m.outside].join(', ')}`)
    }
    await p.close()
  }

  // ── 4. the twenty-three tabs in every language ────────────────────────────────────────────────────
  for (const locale of LOCALES) {
    const p = await openSettings(SIZES[0], { 'nexus.locale': locale })
    if (!p) continue
    const m = await p.evaluate(`(() => { const rail = document.querySelector('.settings-tabs'), r = rail.getBoundingClientRect()
      const tabs = [...rail.querySelectorAll('[role=tab]')], drawn = tabs.filter((t) => t.offsetHeight > 0)
      // A name wider or taller than its own box is cut; a tab out of the list's box is clipped.
      const cutOff = (t) => { const n = t.querySelector('.settings-tab-name'); return n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1 || t.scrollHeight > t.clientHeight + 1 }
      // 1 px, not a few: in Chinese a page's name can be one character, and where no font has it the box drawn for it is
      // narrow enough to stand whole in 6 px (CI's runner, 2026-12-25).
      const one = drawn[1].querySelector('.settings-tab-name'); one.style.cssText = 'flex:none;width:1px;white-space:nowrap'
      const control = cutOff(drawn[1]); one.style.cssText = ''
      const clipped = drawn.filter((t) => { const q = t.getBoundingClientRect(); return cutOff(t) || q.right > r.right + 1 || q.left < r.left - 1 || !t.title.startsWith(t.querySelector('.settings-tab-name').textContent) }).map((t) => t.textContent.trim())
      return { n: tabs.length, sideways: rail.scrollWidth - rail.clientWidth, down: rail.scrollHeight - rail.clientHeight, clipped, control } })()`)
    record[`rail-${locale}`] = m
    if (m.n !== reg.SETTINGS_TABS.length) red(`${locale}: the rail draws ${m.n} tabs, the registry has ${reg.SETTINGS_TABS.length}`)
    if (m.sideways > 1 || m.clipped.length) red(`${locale}: the tab rail overflows (${m.sideways} px; clipped: ${m.clipped.join(', ') || 'none'})`)
    if (!m.control) red(`${locale}: control: a page name held to 1 px did not read as cut, so none could be seen`)
    // The control: a list cut short must read as rows out of sight.
    const cut = await p.evaluate(`(async () => { const rail = document.querySelector('.settings-tabs'); rail.style.maxHeight = '150px'; await new Promise((r) => setTimeout(r, 300))
      const n = ${UNSEEN}.length; rail.style.maxHeight = ''; await new Promise((r) => setTimeout(r, 300)); return n })()`)
    if (!cut) red(`${locale}: control: a list cut to 150 px read as every page in sight, so none out of it could be seen`)
    // With Modes open the list is at its longest: on a mode page, and opened by hand from another.
    const row = (i) => `document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click()`
    for (const [what, act] of [['on CW', row(reg.SETTINGS_TABS.findIndex((t) => t.id === 'cw'))],
      ['with Modes opened by hand', `${row(0)}; setTimeout(() => document.querySelector('.settings-tabgroup[data-group=modes] .settings-tabfold').click(), 100)`]]) {
      await p.evaluate(`${act}; 1`); await sleep(500)
      const unseen = await p.evaluate(UNSEEN)
      if (unseen.length) red(`${locale} ${what}: neither in sight nor named by a fold: ${unseen.join(', ')}`)
    }
    for (const [key, i] of [['End', reg.SETTINGS_TABS.length - 1], ['Home', 0]]) {
      const seen = await p.evaluate(`(async () => {
        const rail = document.querySelector('.settings-tabs')
        rail.querySelector('[role=tab][aria-selected="true"]').dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true }))
        await new Promise((r) => setTimeout(r, 400))
        const b = rail.querySelectorAll('[role=tab]')[${i}], q = b.getBoundingClientRect(), r = rail.getBoundingClientRect()
        const e = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)
        return { on: b.getAttribute('aria-selected') === 'true', inSight: q.top >= r.top - 1 && q.bottom <= r.bottom + 1 && !!e && b.contains(e) } })()`)
      if (!seen.on || !seen.inSight) red(`${locale}: ${key} in the tab list ${seen.on ? 'opened a page whose row is out of sight' : 'did not open the page'} at 1366×768`)
    }
    await p.close()
  }

  // ── 7. the Open Spotting Network's switches stay under what they send ─────────────────────────
  {
    const CONSENT = `(() => {
      const section = document.getElementById('settings-open-spotting-network')
      const points = [...(section?.querySelectorAll('.osn-consent li') ?? [])], switches = [...(section?.querySelectorAll('[role=switch]') ?? [])]
      if (!points.length || !switches.length) return null
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } }
      return { points: points.map(box), switches: switches.map((s) => ({ name: s.closest('label')?.textContent.trim() ?? '', ...box(s) })) }
    })()`
    const faults = (m) => {
      const last = m.points[m.points.length - 1]
      const out = []
      if (m.points.some((q) => q.left !== last.left)) out.push('the points are split over two columns')
      for (const s of m.switches) {
        if (s.left < last.left - 40 || s.right > last.right + 1) out.push(`"${s.name}" is in another column than the points`)
        else if (s.top < last.bottom) out.push(`"${s.name}" stands above the last point`)
      }
      return out
    }
    const IN_USE = { takePart: true, showScores: true, consented: true, figures: true, sendHeard: true }
    const cases = [FLOOR, MID, FHD, QHD, UWQHD].flatMap((size) => [[size, 'en', null], [size, 'en', IN_USE]])
    for (const locale of ['de', 'ru']) for (const size of [FLOOR, FHD]) cases.push([size, locale, IN_USE])
    for (const [size, locale, osn] of cases) {
      const where = `${size.name} in ${locale}, the network ${osn ? 'in use' : 'off'}`
      const p = await openSettings(size, { 'nexus.locale': locale, ...(osn ? { 'probe.osn': JSON.stringify(osn) } : {}) })
      if (!p) continue
      await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${reg.SETTINGS_TABS.findIndex((t) => t.id === 'spots')}].click(); 1`)
      const m = await app.settle(p, CONSENT, 40, 300)
      if (!m) { never(`${where}: the Open Spotting Network section never drew`); await p.close(); continue }
      // Take part and Show scores; in use, Share what my radio decodes (drawn while taking part) and the notices' switch too.
      if (m.switches.length !== (osn ? 4 : 2)) red(`${where}: ${m.switches.length} switches in the section`)
      // SETTINGS_SHOTS=<dir> keeps pictures of the section at the floor in English, in use, for the operator to read.
      if (process.env.SETTINGS_SHOTS && size === FLOOR && locale === 'en' && osn) {
        const HEARD_POINT = `[...document.querySelectorAll('#settings-open-spotting-network .osn-consent li')].find((li) => li.textContent.startsWith('“Share what my radio decodes”'))`
        const SWITCH = `[...document.querySelectorAll('#settings-open-spotting-network [role=switch]')].find((s) => s.closest('label')?.textContent.trim() === 'Share what my radio decodes')`
        const COUNTS = `document.querySelector('#settings-open-spotting-network .osn-heard-sent')?.closest('.settings-field')`
        for (const [at, el] of [['point', HEARD_POINT], ['switches', SWITCH], ['counts', COUNTS]]) {
          await p.evaluate(`(() => { (${el})?.scrollIntoView({ block: 'center' }); return 1 })()`)
          await sleep(400)
          const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
          await writeFile(join(process.env.SETTINGS_SHOTS, `settings-osn-en-${size.w}x${size.h}-${at}.png`), Buffer.from(data, 'base64'))
        }
      }
      const bad = faults(m)
      if (bad.length) red(`${where}: ${bad.join('; ')}`)
      if (size === FHD && locale === 'en' && !osn) {
        await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.osn-choice [role=switch]{transform:translateX(100vw)}'; document.head.appendChild(s); return 1 })()`)
        await sleep(600)
        if (!faults(await p.evaluate(CONSENT)).length) red('control: with the switches pushed a page to the right, none was seen apart from the points, so none could be')
      }
      await p.close()
    }
  }

  // 8. Every "?" can be pressed.
  {
    const ASKS = `(() => {
      const out = { asks: 0, bad: [] }
      const covered = (b) => { const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !e || !b.contains(e) }
      for (const b of document.querySelectorAll('.settings-panel .settings-help-btn')) {
        if (!b.offsetWidth || b.closest('details:not([open])')) continue
        out.asks++
        b.scrollIntoView({ block: 'center' })
        const r = b.getBoundingClientRect(), name = b.getAttribute('aria-label')
        if (r.width < 24 || r.height < 24) out.bad.push(name + ' is ' + r.width + 'x' + r.height)
        if (covered(b)) out.bad.push(name + ' is covered')
        for (const c of b.closest('.settings-field')?.querySelectorAll('input, select, textarea, button') ?? []) {
          if (c === b || !c.offsetWidth) continue
          const q = c.getBoundingClientRect()
          if (q.left < r.right - 4 && q.right > r.left + 4 && q.top < r.bottom - 5 && q.bottom > r.top + 5) { out.bad.push(name + ' stands on a control'); break }
        }
      }
      return out
    })()`
    const ALWAYS = `(() => { const b = document.querySelector('.settings-help-always [role=switch]'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.left >= 0 && r.right <= innerWidth && !!e && b.contains(e) })()`
    for (const locale of ['en', 'de']) {
      const p = await openSettings(FLOOR, { 'nexus.locale': locale })
      if (!p) continue
      let asks = 0
      for (const [i, tab] of reg.SETTINGS_TABS.entries()) {
        await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click(); 1`)
        await sleep(400)
        const m = await p.evaluate(ASKS)
        asks += m.asks
        if (m.bad.length) red(`${tab.id} in ${locale}: ${m.bad.join('; ')}`)
        const opened = m.asks === 0 || (await p.evaluate(`(async () => {
          const b = [...document.querySelectorAll('.settings-panel .settings-help-btn')].find((x) => x.offsetWidth && !x.closest('details:not([open])'))
          b.click(); await new Promise((r) => setTimeout(r, 100))
          const ok = b.getAttribute('aria-expanded') === 'true' && b.getAttribute('aria-controls').split(' ').some((id) => document.getElementById(id)?.offsetHeight > 0)
          b.click(); return ok
        })()`))
        if (!opened) red(`${tab.id} in ${locale}: a "?" pressed showed no help`)
      }
      if (asks < 100) red(`only ${asks} help buttons were found in ${locale}, so the checks above say little`)
      if (!(await p.evaluate(ALWAYS))) red(`"Always show help" cannot be pressed at ${FLOOR.name} in ${locale}`)
      await p.evaluate(`document.querySelector('.settings-help-always [role=switch]').click(); 1`)
      await sleep(300)
      if (await p.evaluate(`document.querySelectorAll('.settings-help-btn, .settings-scroll [data-help-name][hidden]').length`)) red(`with "Always show help" on, a help text is still shut in ${locale}`)
      if (locale === 'en') {
        await p.evaluate(`document.querySelector('.settings-help-always [role=switch]').click(); 1`)
        await p.resize({ w: 390, h: 844, scale: 1 })
        await sleep(600)
        const list = `document.querySelector('.settings-all').click(); 1`
        await p.evaluate(list); await sleep(300)
        if (!(await p.evaluate(ALWAYS))) red('"Always show help" cannot be pressed in a 390 px wide window')
        await p.evaluate(list); await sleep(300)
        for (const [i, tab] of reg.SETTINGS_TABS.entries()) {
          await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click(); 1`)
          await sleep(400)
          const m = await p.evaluate(ASKS)
          if (m.bad.length) red(`${tab.id} in a 390 px wide window: ${m.bad.join('; ')}`)
        }
        await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${reg.SETTINGS_TABS.findIndex((t) => t.id === 'station')}].click(); 1`)
        await sleep(400)
        await p.evaluate(`(() => { const f = document.querySelector('.settings-help-btn').parentElement; const d = document.createElement('div'); d.style.cssText = 'position:absolute;inset:0;z-index:9'; f.appendChild(d); return 1 })()`)
        if (!(await p.evaluate(ASKS)).bad.some((x) => x.endsWith('covered'))) red('control: a "?" with a sheet laid over it was not seen')
      }
      await p.close()
    }
  }
  // 9. My station.
  {
    const PAGE = `(() => {
      const out = { parts: 0, bad: [] }
      const buttons = [...document.querySelectorAll('.station-part-btn, .station-also button, .station-need button')]
      out.parts = document.querySelectorAll('.station-part-btn').length
      for (const b of buttons) {
        b.scrollIntoView({ block: 'center' })
        const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2), name = b.textContent.trim().slice(0, 40)
        if (!e || !b.contains(e)) out.bad.push(name + ' is covered')
        if (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1) out.bad.push(name + ' runs out of its box')
      }
      const key = [...document.querySelectorAll('.station-key .station-light')].map((l) => { const c = getComputedStyle(l); return [c.borderRadius, c.transform, c.borderTopWidth].join() })
      if (key.length !== 4 || new Set(key).size !== 4) out.bad.push('the four lights are ' + new Set(key).size + ' shapes')
      return out
    })()`
    const PHONE = { w: 390, h: 844, scale: 1, name: '390×844' }
    const cases = [[FLOOR, 'en', ''], [FLOOR, 'en', 'larger'], [FHD, 'en', ''], [PHONE, 'en', ''], [PHONE, 'en', 'larger'], [FLOOR, 'de', ''], [FLOOR, 'ru', ''], [FLOOR, 'ru', 'larger'], [PHONE, 'ru', '']]
    for (const [size, locale, text] of cases) {
      const where = `My station at ${size.name} in ${locale}${text && ', Larger text'}`
      const p = await openSettings(size, { 'nexus.locale': locale, ...(text ? { 'nexus-text-size': text } : {}) })
      if (!p) continue
      const m = await p.evaluate(PAGE)
      if (m.parts !== 5) red(`${where}: ${m.parts} parts`)
      if (m.bad.length) red(`${where}: ${m.bad.join('; ')}`)
      if (size === FLOOR && locale === 'en' && !text) {
        for (const part of ['station', 'sound', 'radio', 'power', 'antenna']) {
          await p.evaluate(`(() => { document.querySelectorAll('.settings-tabs [role=tab]')[0].click(); return 1 })()`)
          await sleep(400)
          await p.evaluate(`document.querySelector('.station-part-btn[data-part="${part}"]').click(); 1`)
          await sleep(1500)
          const at = await p.evaluate(`(() => { const a = document.activeElement, s = document.querySelector('.settings-scroll'), r = a.getBoundingClientRect(), b = s.getBoundingClientRect()
            return { tab: document.querySelector('.settings-tabs [aria-selected="true"]').textContent.trim(), held: s.contains(a) && a !== s, seen: r.top >= b.top - 2 && r.bottom <= b.bottom + 2 } })()`)
          // The sound stands on Radio, with its radio.
          if (at.tab !== tabLabel(part === 'sound' ? 'radio' : part)) red(`${where}: a press on ${part} opened ${at.tab}`)
          else if (!at.held || !at.seen) red(`${where}: a press on ${part} left the keys ${at.held ? 'out of view' : 'off the page it opened'}`)
        }
        await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[0].click(); 1`)
        await sleep(400)
        await p.evaluate(`(() => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;inset:0;z-index:9'; const f = document.querySelector('.station-part'); f.style.position = 'relative'; f.appendChild(d); return 1 })()`)
        if (!(await p.evaluate(PAGE)).bad.some((x) => x.endsWith('covered'))) red('control: a part with a sheet laid over it was not seen')
      }
      await p.close()
    }
  }

  // ── 10. what waits is said and can be pressed ──────────────────────────────────────────────────
  // At 1366×768 in English, German and Russian and at 390×844, with a radio connection, a sound device and a transmit
  // safety value all changed and not applied: the bar stands inside the window under the cards, every button of it and
  // of the safety row is what a press at its middle meets, the cards keep at least 200 px, and the page does not go sideways.
  // Its control: a sheet laid over the bar must be seen.
  {
    const SET = `(el, v) => { const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) }`
    const BAR = `(async () => {
      const bad = []
      const bar = document.querySelector('.settings-savebar'), sc = document.querySelector('.settings-scroll')
      const b = bar.getBoundingClientRect(), s = sc.getBoundingClientRect()
      if (b.bottom > innerHeight + 1 || b.top < s.bottom - 1) bad.push('the bar is not under the cards inside the window: ' + [b.top, b.bottom, s.bottom, innerHeight].map(Math.round))
      if (s.height < 200) bad.push('the cards are left ' + Math.round(s.height) + ' px')
      if (document.documentElement.scrollWidth > innerWidth + 1 || bar.scrollWidth > bar.clientWidth + 1 || sc.scrollWidth - sc.clientWidth > (window.__wide ?? 0) + 1) bad.push('it goes sideways')
      const last = bar.lastElementChild.getBoundingClientRect()
      if (bar.scrollHeight <= bar.clientHeight + 1 && b.bottom - last.bottom > 40) bad.push('the bar ends in ' + Math.round(b.bottom - last.bottom) + ' px of nothing')
      const buttons = [...document.querySelectorAll('.settings-savebar button, .settings-notsaved button')].filter((x) => x.offsetHeight > 0)
      for (const x of buttons) {
        x.scrollIntoView({ block: 'nearest' }); await new Promise((r) => setTimeout(r, 30))
        const r = x.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        if (!(at && x.contains(at))) bad.push('"' + x.textContent.trim() + '" is covered')
      }
      return { bad, buttons: buttons.length, groups: document.querySelectorAll('.settings-waits[data-group]').length, safety: document.querySelectorAll('.settings-notsaved').length }
    })()`
    for (const [locale, size] of [['en', FLOOR], ['de', FLOOR], ['ru', FLOOR], ['en', { w: 390, h: 844, scale: 1, name: '390x844' }]]) {
      const p = await openSettings(size, { 'nexus.locale': locale })
      if (!p) continue
      const tab = (id) => p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${reg.SETTINGS_TABS.findIndex((t) => t.id === id)}].click(); 1`)
      await tab('radio'); await sleep(500)
      await p.evaluate(`document.querySelectorAll('.settings-settled button[aria-expanded="false"]').forEach((b) => b.click()); 1`)
      await sleep(300)
      const changed = await p.evaluate(`(() => {
        const set = ${SET}
        const boxes = [...document.querySelectorAll('.settings-waitsfor:not([hidden])')]
        const pick = (el) => { const o = el && [...el.options].find((o) => !o.disabled && o.value !== el.value); if (o) set(el, o.value); return !!o }
        const ptt = boxes.flatMap((b) => [...b.querySelectorAll('select')]).find((s) => [...s.options].some((o) => o.value === 'vox'))
        return { ptt: pick(ptt) }
      })()`)
      changed.audio = await p.evaluate(`(() => {
        const set = ${SET}
        const el = document.querySelector('#settings-audio .settings-waitsfor select'), o = el && [...el.options].find((o) => !o.disabled && o.value !== el.value)
        if (o) set(el, o.value)
        return !!o
      })()`)
      await tab('power'); await sleep(500)
      // Some rows of this tab are wider than a phone whatever waits: what waits may not add to it.
      await p.evaluate(`(() => { const s = document.querySelector('.settings-scroll'); window.__wide = s.scrollWidth - s.clientWidth })()`)
      await p.evaluate(`(() => { const set = ${SET}; const w = document.querySelector('[data-setting="txWatchdogMin"]'); w.scrollIntoView({ block: 'center' }); set(w, '3') })()`)
      await sleep(400)
      const at = `${locale} at ${size.name ?? size.w}`
      const m = await p.evaluate(BAR)
      if (!changed.ptt || !changed.audio || m.groups !== 1 || m.safety !== 1 || m.buttons < 5) red(`what waits was not all drawn in ${at}: ${JSON.stringify({ changed, ...m })}`)
      if (m.bad.length) red(`what waits, ${at}: ${m.bad.join('; ')}`)
      if (locale === 'en' && size === FLOOR) {
        // Pressed with the keyboard, each of these goes away with its line: the keyboard is then on the limit's box or on
        // the bar's line, never at the top of the window, and the line says what became of it.
        const enter = async (sel) => {
          if (!(await p.evaluate(`(() => { const b = document.querySelector('${sel}'); b?.focus(); return !!b && document.activeElement === b })()`))) return { on: `no ${sel} to press` }
          for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
          await sleep(1500)
          return p.evaluate(`(() => { const a = document.activeElement; return { on: a.dataset.setting || a.className || a.tagName, line: document.querySelector('.settings-saveline')?.textContent ?? '', left: document.querySelectorAll('${sel}').length } })()`)
        }
        const after = [['Keep', '.settings-notsaved .settings-refresh', 'txWatchdogMin', 'Put back: '], ['Save', '.settings-notsaved .settings-save', 'txWatchdogMin', 'Saved: '], ['Apply', '.settings-waits[data-group=radio] .settings-save', 'settings-saveline', 'Saved: ']]
        for (const [what, sel, on, line] of after) {
          if (what === 'Save') {
            await p.evaluate(`(() => { const set = ${SET}; set(document.querySelector('[data-setting="txWatchdogMin"]'), '4') })()`)
            await sleep(400)
          }
          const got = await enter(sel)
          if (!got.on.includes(on) || !got.line.startsWith(line) || got.left) red(`${what} by the keyboard: ${JSON.stringify(got)}`)
        }
        await p.evaluate(`(() => { const set = ${SET}; set(document.querySelector('[data-setting="txWatchdogMin"]'), '5') })()`)
        await sleep(400)
        await p.evaluate(`(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;z-index:9999'; document.body.appendChild(d) })()`)
        if (!(await p.evaluate(BAR)).bad.some((x) => x.endsWith('covered'))) red('control: a sheet laid over the bar was not seen')
      }
      await p.close()
    }
  }
  // 11. The list behind "All settings".
  {
    const PHONE = { w: 390, h: 844, scale: 1 }
    const LOOK = `(() => { const box = (q) => { const e = document.querySelector(q), r = e?.getBoundingClientRect(); return r && r.width > 0 && r.height > 0 ? { w: Math.round(r.width), h: Math.round(r.height), met: (() => { const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!at && e.contains(at) })() } : null }
      return { button: box('.settings-all'), rail: box('.settings-rail'), page: box('.settings-scroll'), sideways: document.querySelector('.settings-all').scrollWidth - document.querySelector('.settings-all').clientWidth } })()`
    for (const [locale, more] of [['en', {}], ['de', {}], ['ru', {}], ['en', { 'nexus-text-size': 'larger' }]]) {
      const p = await openSettings(PHONE, { 'nexus.locale': locale, ...more })
      if (!p) continue
      const at = `on a phone in ${locale}${more['nexus-text-size'] ? ' with Larger text' : ''}`
      const shut = await p.evaluate(LOOK)
      if (!shut.button?.met || shut.button.h < 40) red(`${at}: "All settings" cannot be pressed: ${JSON.stringify(shut.button)}`)
      if (shut.rail || !shut.page || shut.page.w < shut.button.w) red(`${at}: the page does not have the window: ${JSON.stringify(shut)}`)
      if (shut.sideways > 1) red(`${at}: "All settings" runs out of its row by ${shut.sideways} px`)
      await p.evaluate(`document.querySelector('.settings-all').click(); 1`); await sleep(500)
      const open = await p.evaluate(LOOK)
      if (!open.rail || open.rail.w < open.button.w || open.page) red(`${at}: the list does not take the page's place: ${JSON.stringify(open)}`)
      // A thumb walks it: every row, fold and foot is met once scrolled to, and a page in a shut fold is named by it.
      const unmet = await p.evaluate(`(() => { const rail = document.querySelector('.settings-rail')
        const bad = [...rail.querySelectorAll('.settings-tab, .settings-tabfold, .settings-help-always button')].filter((b) => b.offsetHeight > 0).filter((b) => { b.scrollIntoView({ block: 'center' })
          const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !e || !b.contains(e) || r.height < 24 }).map((b) => b.textContent.trim())
        for (const rows of rail.querySelectorAll('.settings-tabrows[hidden]')) for (const t of rows.querySelectorAll('.settings-tab-name')) if (!rows.parentElement.querySelector('.settings-tabfold')?.title.split(', ').includes(t.textContent)) bad.push(t.textContent)
        rail.scrollTop = 0; return bad })()`)
      if (unmet.length) red(`${at}: in the list, out of reach or not named by a fold: ${unmet.join(', ')}`)
      await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${reg.SETTINGS_TABS.findIndex((t) => t.id === 'power')}].click(); 1`); await sleep(400)
      const after = await p.evaluate(LOOK)
      if (after.rail || !after.page) red(`${at}: a page picked did not put the list away: ${JSON.stringify(after)}`)
      if (locale === 'en' && !more['nexus-text-size']) {
        await p.evaluate(`(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;z-index:9999'; document.body.appendChild(d) })()`)
        if ((await p.evaluate(LOOK)).button.met) red('control: a sheet laid over "All settings" was not seen')
      }
      await p.close()
    }
  }

  // 12. What was changed is marked.
  {
    const DOT = `(() => {
      const label = document.querySelector('.settings-scroll [data-changed]'); if (!label) return null
      const rgb = (c) => { const x = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data] }
      const light = ([r, g, b]) => { const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      let back = label; while (back && rgb(getComputedStyle(back).backgroundColor)[3] < 255) back = back.parentElement
      const s = getComputedStyle(label, '::before'), a = light(rgb(s.backgroundColor)), b = light(rgb(getComputedStyle(back ?? document.body).backgroundColor))
      return { name: label.textContent.trim(), w: parseFloat(s.width), h: parseFloat(s.height), ratio: Math.round(100 * (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) / 100 } })()`
    const BACK = `(() => { const page = document.querySelector('.settings-changed'); const buttons = [...(page?.querySelectorAll('button:not([hidden])') ?? [])]
      const bad = buttons.filter((b) => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.height < 24 || !e || !b.contains(e) }).map((b) => b.getAttribute('aria-label'))
      const sc = document.querySelector('.settings-scroll'); return { n: buttons.length, lines: page?.querySelectorAll('li').length ?? 0, bad, sideways: sc.scrollWidth - sc.clientWidth } })()`
    for (const theme of ['dark', 'light']) for (const size of [FLOOR, { w: 390, h: 844, scale: 1, name: '390x844' }]) {
      const at = `${theme} at ${size.name}`
      const p = await openSettings(size, { 'tempo-theme': theme, 'probe.settings': JSON.stringify({ cwPitchHz: 650, popupCorner: 'top-left', txWatchdogMin: 9 }) })
      if (!p) continue
      await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${reg.SETTINGS_TABS.findIndex((t) => t.id === 'cw')}].click(); 1`); await sleep(500)
      const dot = await p.evaluate(DOT)
      if (!dot || dot.w < 6 || dot.h < 6 || dot.ratio < 3) red(`${at}: a changed setting's dot: ${JSON.stringify(dot)}`)
      if (size !== FLOOR) { await p.evaluate(`document.querySelector('.settings-all').click(); 1`); await sleep(400) }
      const row = await p.evaluate(`(() => { const b = document.querySelector('.settings-changed-row'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { met: !!e && b.contains(e), wide: b.scrollWidth - b.clientWidth, n: Number(b.textContent.match(/\\d+/)?.[0]) } })()`)
      if (!row.met || row.wide > 1 || !(row.n >= 3)) red(`${at}: "What I changed" in the list: ${JSON.stringify(row)}`)
      await p.evaluate(`document.querySelector('.settings-changed-row').click(); 1`); await sleep(500)
      const back = await p.evaluate(BACK)
      if (back.lines !== row.n || back.n < 3 || back.bad.length || back.sideways > 1) red(`${at}: the page "What I changed": ${JSON.stringify(back)}`)
      if (theme === 'dark' && size === FLOOR) {
        await p.evaluate(`document.querySelectorAll('.settings-tabs [role=tab]')[${reg.SETTINGS_TABS.findIndex((t) => t.id === 'cw')}].click(); document.documentElement.style.setProperty('--setting-changed', 'var(--panel)'); 1`); await sleep(500)
        if ((await p.evaluate(DOT))?.ratio >= 3) red('control: a dot the colour of the page was not seen')
      }
      await p.close()
    }
  }

  // 13. The mark of what waits, and the search's answers, are whole.
  {
    const PLANT = `(() => { let n = 0
      for (const e of document.querySelectorAll('.settings-scroll input[type=text], .settings-scroll input[type=number], .settings-scroll input:not([type])')) {
        if (e.disabled || e.readOnly || n > 5) continue
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, e.type === 'number' ? '7' : 'x1')
        e.dispatchEvent(new Event('input', { bubbles: true })); n++ }
      return n })()`
    const MARKS = `(() => { const list = document.querySelector('.settings-tabs'), r = list.getBoundingClientRect(), right = r.left + list.clientLeft + list.clientWidth
      const bad = []
      const marks = [...list.querySelectorAll('.settings-tab-waits')].filter((m) => m.offsetWidth > 0)
      for (const m of marks) { m.scrollIntoView({ block: 'nearest', inline: 'nearest' }); list.scrollLeft = 0; list.closest('.settings-rail').scrollLeft = 0
        const q = m.getBoundingClientRect(), e = document.elementFromPoint(q.right - 2, q.y + q.height / 2)
        if (q.right > Math.min(right, innerWidth) + 1 || q.left < r.left - 1 || !e || !m.parentElement.contains(e)) bad.push(m.parentElement.textContent.trim() + ' ' + Math.round(q.left) + '..' + Math.round(q.right) + ' in ..' + Math.round(right)) }
      return { n: marks.length, sideways: list.scrollWidth - list.clientWidth, bad } })()`
    const ANSWERS = `(() => { const u = document.querySelector('.settings-search-results'); if (!u) return null
      const r = u.getBoundingClientRect(), y = r.top + 20, seen = (x) => u.contains(document.elementFromPoint(x, y))
      const over = [...u.querySelectorAll('span, button')].filter((e) => { const q = e.getBoundingClientRect(); return q.width > 0 && (q.right > Math.min(innerWidth, r.right) + 1 || q.left < r.left - 1) }).map((e) => e.textContent.slice(0, 40))
      return { n: u.querySelectorAll('[role=option]').length, x: [Math.round(r.left), Math.round(r.right), innerWidth], seen: seen(r.left + 4) && seen(r.right - 20), sideways: u.scrollWidth - u.clientWidth, over } })()`
    const PHONE = { w: 390, h: 844, scale: 1, name: '390x844' }
    const answersBad = (a) => !a || !a.n || a.x[0] < 0 || a.x[1] > a.x[2] || !a.seen || a.sideways > 1 || a.over.length > 0
    const marksBad = (m) => m.n < 2 || m.sideways > 1 || m.bad.length > 0
    for (const locale of LOCALES) for (const size of [FLOOR, PHONE]) {
      const p = await openSettings(size, { 'nexus.locale': locale, 'probe.settings': JSON.stringify({ rigModel: 3073, serialPort: 'COM5' }) })
      if (!p) continue
      for (const id of ['uploads', 'js8', 'power', 'programs', 'spots']) {
        await p.evaluate(`document.querySelector('.settings-tab[data-page=${id}]').click(); 1`); await sleep(200)
        await p.evaluate(`document.querySelectorAll('.service-line[aria-expanded=false], .settings-scroll .settings-group-toggle[aria-expanded=false]').forEach((x) => x.click()); 1`); await sleep(100)
        await p.evaluate(PLANT); await sleep(100)
      }
      await p.evaluate(`document.querySelector('.settings-tab[data-page=home]').click(); 1`)
      for (const text of ['', 'large', 'larger']) {
        const at = `${locale}${text && ', ' + text + ' text'} at ${size.name}`
        await p.evaluate(`(() => { ${text ? `document.documentElement.dataset.textSize = '${text}'` : 'delete document.documentElement.dataset.textSize'}; window.dispatchEvent(new Event('resize')); return 1 })()`); await sleep(400)
        const list = (open) => size === PHONE && p.evaluate(`(() => { const b = document.querySelector('.settings-all'); if ((b.getAttribute('aria-expanded') === 'true') !== ${open}) b.click(); return 1 })()`)
        await list(true); await sleep(200)
        const m = await p.evaluate(MARKS)
        if (marksBad(m)) red(`${at}: the marks of what waits in the list of pages: ${JSON.stringify(m)}`)
        await p.evaluate(`(() => { const e = document.querySelector('.settings-search-input'); e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'LoTW'); e.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()`); await sleep(250)
        const a = await p.evaluate(ANSWERS)
        if (answersBad(a)) red(`${at}: the search's answers: ${JSON.stringify(a)}`)
        if (process.env.SETTINGS_SHOTS) {
          const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
          await writeFile(join(process.env.SETTINGS_SHOTS, `settings-search-${size.w}-${locale}-${text || 'normal'}.png`), Buffer.from(data, 'base64'))
        }
        if (locale === 'en' && !text) {
          await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'probe-push'; s.textContent = '.settings-search-results{transform:translateX(1200px)}.settings-tab-waits{transform:translateX(60px)}'; document.head.appendChild(s); return 1 })()`); await sleep(100)
          if (!answersBad(await p.evaluate(ANSWERS))) red('control: answers pushed out of the window were not seen')
          if (!marksBad(await p.evaluate(MARKS))) red('control: marks pushed out of the list were not seen')
          await p.evaluate(`document.getElementById('probe-push').remove(); 1`)
        }
        await p.evaluate(`(() => { const e = document.querySelector('.settings-search-input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); e.blur(); return 1 })()`)
      }
      await p.close()
    }
  }

  // 15. The menus of Alert sounds on a computer driving a station.
  {
    const OWN = `(() => [...document.querySelectorAll('.alert-sound-menu')].filter((m) => m.value === 'file' || m.value === 'voice').map((m) => {
      const line = m.closest('.settings-field').querySelector('[data-standard-here]')
      if (!line) return { text: null }
      line.scrollIntoView({ block: 'center' })
      const r = line.getBoundingClientRect(), card = m.closest('.settings-field').getBoundingClientRect(), menu = m.getBoundingClientRect()
      const words = document.createRange(); words.selectNodeContents(line)
      const rects = [...words.getClientRects()], over = (q) => { const e = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); return !e || !line.contains(e) }
      return { text: line.textContent, whole: rects.length > 0 && rects.every((q) => q.left >= r.left - 1 && q.right <= r.right + 1 && q.top >= r.top - 2 && q.bottom <= r.bottom + 2),
        inCard: r.left >= card.left - 1 && r.right <= card.right + 1 && r.bottom <= card.bottom + 1 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        under: Math.round(r.top - menu.bottom), covered: rects.some(over) }
    }))()`
    const bad = (m, here) => m.text !== here || !m.whole || !m.inCard || m.under < -1 || m.under > 40 || m.covered
    const sounds = ['txState', 'decodeTick', 'cwTurn', 'logPrompt', 'myCall', 'newOne', 'cq', 'pota']
    const soundTones = Object.fromEntries(sounds.map((id, i) => [id, i % 2 ? 'file' : 'voice']))
    for (const locale of LOCALES) {
      const here = (await app.server.ssrLoadModule(`/src/i18n/${locale}.ts`))[locale === 'zh-hant' ? 'ZH_HANT' : locale.toUpperCase()]['settings.sounds.tone.standardHere']
      const p = await openSettings(FLOOR, { 'nexus.locale': locale, 'probe.driving': '1', 'probe.settings': JSON.stringify({ soundTones, stationOnlySettings: ['soundFiles'] }) })
      if (!p) continue
      await p.evaluate(`document.querySelector('.settings-tab[data-page=spots]').click(); 1`); await sleep(400)
      await p.evaluate(`document.querySelectorAll('.settings-scroll .settings-group-toggle[aria-expanded=false]').forEach((x) => x.click()); 1`); await sleep(200)
      for (const text of ['', 'larger']) {
        const where = `${locale}${text && ', larger text'} at ${FLOOR.name}, driving a station`
        await p.evaluate(`(() => { ${text ? `document.documentElement.dataset.textSize = '${text}'` : ''}; window.dispatchEvent(new Event('resize')); return 1 })()`); await sleep(400)
        const menus = await p.evaluate(OWN)
        if (menus.length !== sounds.length) red(`${where}: ${menus.length} menus set to a file or the voice, not ${sounds.length}`)
        for (const m of menus) if (bad(m, here)) red(`${where}: the line under a menu of Alert sounds: ${JSON.stringify(m)}`)
        if (process.env.SETTINGS_SHOTS) {
          const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
          await writeFile(join(process.env.SETTINGS_SHOTS, `settings-alert-sounds-driving-${locale}-${text || 'normal'}.png`), Buffer.from(data, 'base64'))
        }
      }
      if (locale === 'en') {
        await p.evaluate(`document.querySelectorAll('[data-standard-here]').forEach((m) => { m.style.cssText = 'width:80px;white-space:nowrap;overflow:hidden' }); 1`)
        if ((await p.evaluate(OWN)).some((m) => !bad(m, here))) red('control: a line held to 80 px did not read as cut')
      }
      await p.close()
    }
  }

  // 16. The long warning of Alert sounds, as a menu is set to a file or the voice.
  {
    for (const locale of ['en', 'de', 'ru']) {
      const words = (await app.server.ssrLoadModule(`/src/i18n/${locale}.ts`))[locale.toUpperCase()]['settings.sounds.ownOnAir']
      const p = await openSettings(FLOOR, { 'nexus.locale': locale, 'probe.settings': JSON.stringify({ soundTones: {}, soundFiles: {} }) })
      if (!p) continue
      const key = async (name, code) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); await sleep(300) }
      await p.evaluate(`document.querySelector('.settings-tab[data-page=spots]').click(); 1`); await sleep(400)
      await p.evaluate(`document.querySelectorAll('.settings-scroll .settings-group-toggle[aria-expanded=false]').forEach((x) => x.click()); 1`); await sleep(200)
      for (const text of ['', 'larger']) {
        await p.evaluate(`(() => { ${text ? `document.documentElement.dataset.textSize = '${text}'` : ''}; window.dispatchEvent(new Event('resize')); return 1 })()`); await sleep(400)
        const count = await p.evaluate(`document.querySelectorAll('.alert-sound-menu').length`)
        if (count !== 8) red(`${locale}: ${count} menus in Alert sounds, not 8`)
        for (let i = 0; i < count; i++) {
          const where = `${locale}${text && ', larger text'} at ${FLOOR.name}, menu ${i + 1} of Alert sounds`
          const LOOK = `(() => {
            const menu = document.querySelectorAll('.alert-sound-menu')[${i}], view = document.querySelector('.settings-scroll').getBoundingClientRect(), m = menu.getBoundingClientRect()
            const out = { choice: menu.value, menuTop: Math.round(m.top - view.top), menuInView: m.top >= view.top && m.bottom <= view.bottom, warning: null }
            const note = [...document.querySelectorAll('#settings-alert-sounds p')].find((n) => n.textContent === ${JSON.stringify(words)})
            if (!note) return out
            const all = document.createRange(); all.selectNodeContents(note)
            const line = all.getClientRects()[0], r = note.getBoundingClientRect(), e = document.elementFromPoint(line.x + 20, line.y + line.height / 2)
            const seen = Math.min(view.bottom, r.bottom) - Math.max(view.top, r.top)
            out.warning = { under: Math.round(line.top - m.bottom), firstLineInView: line.top >= view.top && line.bottom <= view.bottom, covered: !e || !note.contains(e), seen: Math.round(Math.max(0, seen)), tall: Math.round(r.height), sideways: note.scrollWidth - note.clientWidth }
            return out })()`
          const bad = (before, m) => !before.menuInView || before.warning || !['file', 'voice'].includes(m.choice) || Math.abs(m.menuTop - before.menuTop) > 1 || !m.menuInView
            || !m.warning || m.warning.under < 0 || m.warning.under > 100 || !m.warning.firstLineInView || m.warning.covered || m.warning.sideways > 1
          await p.evaluate(`(() => { const m = document.querySelectorAll('.alert-sound-menu')[${i}]; m.scrollIntoView({ block: 'center' }); m.focus({ preventScroll: true }); return 1 })()`); await sleep(200)
          const before = await p.evaluate(LOOK)
          await key('End', 35) // the last choice: the voice, or the file for the decode tick, which has none
          const after = await p.evaluate(LOOK)
          if (bad(before, after)) red(`${where}: the menu moved ${after.menuTop - before.menuTop} px; before ${JSON.stringify(before)}, chosen ${JSON.stringify(after)}`)
          if (process.env.SETTINGS_SHOTS) {
            console.log(`settings-probe: ${where}: moved ${after.menuTop - before.menuTop} px, warning ${JSON.stringify(after.warning)}`)
            const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
            await writeFile(join(process.env.SETTINGS_SHOTS, `settings-alert-sounds-chosen-${locale}-${text || 'normal'}-${i + 1}.png`), Buffer.from(data, 'base64'))
          }
          if (locale === 'en' && i === 4) {
            await p.evaluate(`(() => { const c = document.createElement('p'); c.id = 'probe-planted'; c.className = 'settings-note'; c.textContent = ${JSON.stringify(words)}; document.querySelector('#settings-alert-sounds .settings-grid').before(c); return 1 })()`); await sleep(200)
            const planted = await p.evaluate(LOOK)
            if (Math.abs(planted.menuTop - before.menuTop) <= 1 || !bad(before, planted)) red(`control: with the text at the head of the section nothing read as moved: ${JSON.stringify(planted)}`)
            await p.evaluate(`document.getElementById('probe-planted').remove(); 1`)
          }
          await key('Home', 36)
        }
      }
      await p.close()
    }
  }

  // 17. The rotator's numbers, typed.
  {
    for (const [label, text, says] of [['Azimuth calibration trim', '-1.5'], ['Elevation calibration trim', '-1.5'], ['Azimuth tolerance', '0.5'], ['Elevation tolerance', '0.5'],
      ['Azimuth calibration trim', '-', 'Not saved'], ['Azimuth calibration trim', '-5', 'control']]) {
      const p = await openSettings(FHD, { 'probe.settings': JSON.stringify({ rotatorHost: '127.0.0.1:4533', rotCalAzDeg: 3 }) })
      if (!p) continue
      const box = `document.querySelector('[aria-label="${label} (degrees)"]')`
      await p.evaluate(`document.querySelector('.settings-tab[data-page=antenna]').click(); 1`); await sleep(400)
      await p.evaluate(`document.querySelector('.settings-settled[data-group=rotator] button').click(); 1`); await sleep(300)
      await p.evaluate(`(() => { const e = ${box}; e.scrollIntoView({ block: 'center' }); e.focus(); e.select()
        if (${says === 'control'}) e.addEventListener('input', () => { if (e.value === '') Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '0') })
        return 1 })()`)
      for (const [key, code] of [...[...text].map((c) => [c, { '-': 189, '.': 190 }[c] ?? c.charCodeAt(0)]), ['Tab', 9]]) {
        for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, ...(type === 'keyDown' && key !== 'Tab' ? { text: key } : {}) })
        await sleep(60)
      }
      await sleep(500)
      const line = await p.evaluate(`(document.querySelector('.settings-panel').innerText.match(/^\\s*(?:Saved:|Not saved).*$/m) ?? [''])[0].trim()`)
      const kept = says === 'Not saved' ? line.startsWith(says) : line.endsWith(` is now ${text}.`)
      if (says === 'control' ? kept || !line.endsWith(' is now 5.') : !kept) red(`${says === 'control' ? 'control: ' : ''}"${text}" typed in ${label}: ${JSON.stringify(line)}`)
      await p.close()
    }
  }

  // 18. The line under "Power logged with each contact".
  {
    for (const [size, locale] of [...LOCALES.map((l) => [FLOOR, l]), [FHD, 'en']]) {
      const words = (await app.server.ssrLoadModule(`/src/i18n/${locale}.ts`))[locale === 'zh-hant' ? 'ZH_HANT' : locale.toUpperCase()]['settings.digital.loggedPower.noStation']
      const p = await openSettings(size, { 'nexus.locale': locale, 'probe.settings': JSON.stringify({ stationPowerW: null, logStationPowerWithAmp: false }) })
      if (!p) continue
      const key = async (name, code) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code }); await sleep(300) }
      await p.evaluate(`document.querySelector('.settings-tab[data-page=power]').click(); 1`); await sleep(400)
      await p.evaluate(`document.querySelectorAll('.settings-scroll .settings-group-toggle[aria-expanded=false]').forEach((x) => x.click()); 1`); await sleep(200)
      const MENU = `[...document.querySelectorAll('#settings-amplifier select')].find((s) => s.querySelector('option[value=measured]'))`
      const LOOK = `(() => {
        const menu = ${MENU}; if (!menu) return null
        const scroller = document.querySelector('.settings-scroll'), view = scroller.getBoundingClientRect(), m = menu.getBoundingClientRect()
        // Within the page: the bar at the foot is 2 px lower once it says what was saved, in some languages, whatever was changed.
        const places = [...document.querySelectorAll('.settings-scroll :is(.settings-section, .settings-field, input, select, button)')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y - view.top + scroller.scrollTop, r.width, r.height].map(Math.round).join() })
        const out = { choice: menu.value, places, line: null }
        const line = [...menu.parentElement.children].find((n) => n.textContent === ${JSON.stringify(words)})
        if (!line || getComputedStyle(line).visibility === 'hidden') return out
        const r = line.getBoundingClientRect(), all = document.createRange(); all.selectNodeContents(line); const t = all.getBoundingClientRect()
        const e = document.elementFromPoint(t.x + 10, t.y + 6)
        out.line = { under: Math.round(r.top - m.bottom), whole: t.right <= r.right + 1 && t.bottom <= r.bottom + 1 && line.scrollWidth <= line.clientWidth + 1, inView: r.top >= view.top && r.bottom <= view.bottom && r.right <= view.right, covered: !e || !line.contains(e) }
        return out })()`
      const says = (l) => !!l && l.under >= 0 && l.under <= 20 && l.whole && l.inView && !l.covered
      const moved = (a, b) => a.places.length !== b.places.length || a.places.some((q, i) => q !== b.places[i])
      for (const text of ['', 'larger']) {
        const where = `${locale}${text && ', larger text'} at ${size.name}, Power logged with each contact`
        await p.evaluate(`(() => { ${text ? `document.documentElement.dataset.textSize = '${text}'` : ''}; window.dispatchEvent(new Event('resize')); return 1 })()`); await sleep(400)
        if (!(await p.evaluate(`(() => { const m = ${MENU}; if (!m) return false; m.scrollIntoView({ block: 'center' }); m.focus({ preventScroll: true }); return true })()`))) { red(`${where}: not drawn`); continue }
        await sleep(200)
        const before = await p.evaluate(LOOK)
        await key('End', 35)
        const after = await p.evaluate(LOOK)
        if (before.choice !== 'measured' || before.line) red(`${where}: the line shows before My Station power is picked: ${JSON.stringify({ ...before, places: 0 })}`)
        if (after.choice !== 'station' || !says(after.line)) red(`${where}: picked, the line under the list: ${JSON.stringify({ ...after, places: 0 })}`)
        if (moved(before, after)) red(`${where}: the page moved as My Station power was picked`)
        if (process.env.SETTINGS_SHOTS) {
          const { data } = await p.call('Page.captureScreenshot', { format: 'png' })
          await writeFile(join(process.env.SETTINGS_SHOTS, `settings-logged-power-${locale}-${size.w}-${text || 'normal'}.png`), Buffer.from(data, 'base64'))
        }
        if (locale === 'en' && after.line) {
          const plant = (css) => p.evaluate(`(() => { const m = ${MENU}; m.nextElementSibling.style.cssText = ${JSON.stringify(css)}; return 1 })()`)
          await plant('width:80px;white-space:nowrap;overflow:hidden')
          if (says((await p.evaluate(LOOK)).line)) red('control: the line held to 80 px did not read as cut')
          await plant('display:none')
          if (!moved(after, await p.evaluate(LOOK))) red('control: with the line taken out nothing read as moved')
          await plant('')
        }
        await key('Home', 36)
      }
      await p.close()
    }
  }
} finally {
  await app.stop()
}

if (Object.keys(record.conditional).length) console.log(`settings-probe: not drawn under the stub, by design: ${Object.entries(record.conditional).map(([k, v]) => `${k} (${v})`).join('; ')}`)
for (const [size, tabs] of Object.entries(record.sizes)) console.log(`settings-probe: screens to scroll at ${size}: ${Object.entries(tabs).map(([t, n]) => `${t} ${n}`).join(' · ')}`)
if (process.env.SETTINGS_PROBE_OUT) await writeFile(process.env.SETTINGS_PROBE_OUT, JSON.stringify(record, null, 2))
console.log(code ? `settings-probe: exit ${code}` : 'settings-probe: every section and gear lands, nothing scrolls sideways, the tabs fit in nine languages, and no Open Spotting Network switch stands apart from what it sends')
process.exit(code)
