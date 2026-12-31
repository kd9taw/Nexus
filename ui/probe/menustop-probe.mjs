// ONE CLICK ON STOP TX WITH A MENU OPEN, in real Chrome: `scripts/browser-probe --desktop menustop`.
//
// A Radix menu is modal by default, and a modal menu locks the page's pointer events while it is open, so one click
// on Stop TX only closed the menu and stopped nothing (Help open: halts +0, measured). Every menu now opens through
// ui/src/components/ui/MenuParts.tsx, which is never modal; jsdom cannot hit-test, so this is where the click itself
// is proved. The probe serves the REAL app (index.html, main.tsx, App) with the app's own Vite config and src/api.ts
// swapped for probe/menustop-api.ts, which counts `haltTx`. On the Logbook (whose top bar carries Stop TX) and on
// Operate (whose strip does), at 700×800 (xs) and 2560×1440 (xl) at a pinned 100 %, it opens each menu with a REAL
// click — Help, and the band pill's menu where the screen draws one — and asserts:
//   1. THE MENU OPENED and leaves Stop TX clickable: on a 9 × 5 grid across the button, at least one point is the
//      button itself with the menu open;
//   2. ONE REAL CLICK on that point stops: halts +1, and the menu is closed by it;
//   3. THE KEYBOARD STAYS WHERE THE CLICK PUT IT: Stop TX is focused afterwards, not the menu's button.
// THE CONTROLS, run at every case: the same page with the modal menu's lock planted (`pointer-events: none` on
// <body>, the menu's own layer left live, as Radix's modal menu does it), where the same click must stop NOTHING
// (halts +0); and with the open menu planted over the whole window, where check 1 must see Stop TX covered. If
// either is not caught, that check cannot fail and the probe says so instead of passing.
//
// NOTHING IS DRAWN THROUGH A MENU (the operator's ruling): a menu over Stop TX covers it. Every menu but the two
// below keeps clear of the stop controls (menuClear.ts), and that is what checks 1 to 6b hold.
//
// ANY PART OF STOP TX COVERED IS COVERED. A menu can stand over part of Stop TX and leave its centre free (the band
// menu over 41 % of it, the centre the button's own, was seen at 1366×768 @175 %), and a press on the covered part
// then lands on the menu. The rule the shell probes hold a stop control to is: covered when its centre is not its
// own OR under 90 % of the points of a 9 × 5 grid across it are its own. So, on FT (Operate) and the four digital board frames (RTTY, PSK, JTTY, SSTV) at 1366×768 @175 %, 1920×1080 and 2560×1440:
//   4. EVERY MENU AND POPOVER the screen offers (each `[aria-haspopup]` trigger, scrolled into sight as an operator
//      scrolls, step by step, and opened by a
//      real click) leaves every stop control on screen clear by that rule; the share of each one the overlay itself
//      covers is printed. A trigger that a click reaches and that opens nothing is a red: it measured nothing. One no
//      scroll position brings wholly into the window and on top is a counted skip, named in the result. A MODAL DIALOG
//      one opens (the transmit meters' larger view) covers Stop TX like any dialog: nothing is held while it is open,
//      Esc must close it, and then every stop control must be clear by the rule;
//   5. (A MENU PLANTED OVER THE LEFT 40 % OF STOP TX must come out covered by check 4's rule: check 4's control.)
// CHECK 4 ALSO RUNS IN THE SIMPLE LAYOUT (src/features/layout.ts) on FT, CW and Phone at 1280×720 and 1366×768, where the
// triggers include the Simple layout's sheet buttons (⋯ Radio, ⚙, the strip's ⋯, Tx ▴).
//
// MENUS KEEP CLEAR OF STOP TX (the operator's ruling). A menu opened over the TX strip stood on Stop TX (and, while
// Stop TX was drawn through every overlay, Stop TX hid its "15 m" row on FT at 1366×768). So, on Phone, CW,
// FT and the digital screens at the same windows, and on FT at 1366×768 (the size it was reported at):
//   6. NO ITEM OF AN OPEN MENU OR POPOVER STANDS UNDER A STOP CONTROL'S BOX: every item and control the overlay draws
//      (the part of it in sight, inside whatever clips it) against the box of every stop control on screen. One that
//      meets a stop's box is a red, named with the stop.
// THE CONTROL: the menu planted over part of Stop TX (check 5's plant) must be caught by check 6, or it could not fail.
//   6b. NO MENU'S POINTER STANDS WITHIN GAP OF A STOP CONTROL: a menu the fit moved off its button's column carries a
//      small arrow back at its button (ui/src/components/ui/menuClear.ts), drawn beside the menu, not in it, and not
//      an item, so check 6 never sees it. Every `.ui-menu-pointer` drawn, as the triangle it is (its box, its turn about
//      its foot), against every stop control's box grown by GAP. One that meets it is a red; the pointers measured are
//      counted in the result.
// THE CONTROL: a pointer planted over the left of Stop TX, beside the open Help menu, must be caught by check 6b.
//
// TWO MENUS ARE EXEMPT, BY THE OPERATOR'S RULINGS: FT's mode menu (More modes ▾, 2026-12-05; "I want to go back to the
// FT mode dropdown that goes below the dropdown bar. I don't care if it covers the stop tx button, that is fine.") and
// the band menu, on FT since the same day and on every screen since 2026-12-27 (src/components/BandMenu.tsx, known here
// by its own button, `button.band-menu-trigger`, which nothing else draws).
// Each opens with `overStops` (ui/src/components/ui/MenuParts.tsx): not kept clear, so it may cover Stop TX. So
// checks 4, 6 and 6b do not hold them; instead, opened:
//   7. IT DROPS STRAIGHT BELOW ITS BUTTON: Radix's bottom side, its top under the button's foot, no translate and no
//      pointer from the fit. The mode menu must be opened on FT, and the
//      band menu on every screen covered but the Needed section (which draws none), or the exemption is dead there (a
//      renamed trigger) and that is a red. Its left edge is bandmenu-probe's.
//   8. THEY ARE THE ONLY ONES: any open menu marked `data-over-stops` whose button is not one of those two is a red.
// In checks 1 to 3 the band menu may cover every point of Stop TX (that is the ruling): such a case is printed as a
// note, held to check 7 instead, and Esc must close it, after which Stop TX is on top at its centre and every grid
// point and one real click there stops once. Where it leaves part of Stop TX in sight, a click there must stop, as for
// any menu.
// The plants of checks 5, 6 and 6b (and their controls) use a menu that keeps clear: Help.
// THE CONTROL: that menu planted over part of Stop TX AND marked `data-over-stops` must come out red by the same
// verdict, or the exemption could swallow another menu.
//
// MENUS OPENED FROM A ROW, A CHIP OR THE ATU BUTTON (a station's right-click menu, a band button's Hide menu, ATU's
// "Switch tuner out") open from an anchor span, and the fit places the menu from that button's box: one of no width, or
// a menu that named no button, was skipped, and the menu stood over Stop TX. So, at 1366×768, 1920×1080 and 2560×1440,
// FT's Band Activity row, Phone's first band button, and the ATU button on FT and on Phone (the tuner reported in line,
// pushed in) are each stood just above Stop TX, at its left, and right-clicked for real, and:
//   9. checks 4 and 6 hold for the menu that opens: Stop TX clear by the 90 % rule, and no item of it under a stop
//      control. (Checks 5 and 6's controls are what show those two can fail.)
//   9b. THE RELEASE OF THE RIGHT-CLICK CHOOSES NOTHING. Radix chooses a menu item on any pointer-up that was not pressed
//      on it, and the press that opens these menus is on the row or the chip, so a menu standing over the point
//      pressed was handed the release (FT's Band Activity: "CQ DX from ▸"; elsewhere "Hide every station from …").
//      So each is opened again by a right-click held 150 ms and let go at the same point, near the host's top edge,
//      across its middle and near its foot: the menu must still be open, alone (no submenu), nothing chosen (Radix's
//      own select event, counted), and not standing over the point let go. The row is also stood at the window's foot,
//      where Radix flips the menu above it (a list scrolled to its last row), for this check alone. (Phone's band
//      buttons cannot be: the transmit dock stands along the foot.) THE CONTROL, at every case: the same right-click,
//      the pointer moved onto an item while held and let go there, must be counted as chosen.
//
// THE RIGHT-CLICK MENU (src/components/TextMenu.tsx) opens at the pointer wherever text is highlighted, a stop control
// included. Its button is the pointer's pixel, one px wide, because the fit that keeps a menu clear of the stops
// measures the button and leaves a menu whose button has no width where Radix put it: at 0 px a right-click on Stop TX
// opened the menu over Stop TX. So, on the screens and at the sizes of check 4 (not the Simple rows):
//   10. WITH TEXT HIGHLIGHTED, A RIGHT-CLICK ON EACH STOP CONTROL on screen and on top opens a menu that leaves every
//      stop control clear by check 4's rule, with no item under one (check 6) and no pointer near one (check 6b), and
//      the pixel right-clicked is still the stop control's, so a click there reaches it. On Stop TX the menu must open,
//      or nothing was measured; another stop control that takes no right-click (a disabled one) opens nothing, which
//      covers nothing.
// THE CONTROL: that menu, opened on Stop TX and planted over the left 40 % of it, must come out covered.
//   11. IN A TEXT BOX, nothing highlighted, the right-click menu is the box's own, four rows (Cut, Copy, Paste, Select
//      all) and taller than check 10's one. Right-clicked in each of the three enabled text boxes nearest a stop
//      control, at the point of the box nearest that control (a number box at its text, never its spin buttons), it
//      must open with its four rows and leave every stop control clear by check 10's measures; Esc closes it. Its
//      verdict is check 10's, so check 10's control is its control too. A box that moves out of reach before its
//      right-click is not measured and is counted apart; a screen with text boxes none of which was measured is red.
//
// SCOPE. The default is every check. CI runs it as two halves (scripts/browser-probe's menustop1 and menustop2), each a
// MENUSTOP_SCREENS list of the screens of ALL_COVER_SCREENS (./menustop-screens.mjs) whose checks 4 to 6 and 10 to 11
// it runs; the checks that are not per screen (1 to 3, the Simple layout's rows, 9) ride with the half that has
// `operate`. scripts/gates.test.mjs holds the halves to every screen exactly once, so a half may PASS. MENUSTOP_COVER
// narrows further, for working on one screen, and such a run never says PASS.
//
// exit: 0 every case clear · 1 a red, or a control that could not fail · 2 a page never drew Stop TX, or a
// MENUSTOP_SCREENS name that is not a screen of the probe
import { createServer } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, QHD, metrics, offMatrix } from './sizes.mjs'
import { ALL_COVER_SCREENS } from './menustop-screens.mjs'

/** MENUSTOP_SCREENS=psk,sstv is one of CI's halves (see SCOPE in the header): those screens, and the checks that are not
 *  per screen only when it has `operate`. A name that is not a screen is refused, never silently dropped. */
const HALF = process.env.MENUSTOP_SCREENS ? process.env.MENUSTOP_SCREENS.split(',').map((s) => s.trim()) : null
const strangers = (HALF ?? []).filter((s) => !ALL_COVER_SCREENS.includes(s))
if (strangers.length) {
  console.error(`menustop-probe: MENUSTOP_SCREENS names ${strangers.join(', ')}, not among ${ALL_COVER_SCREENS.join(', ')}`)
  process.exit(2)
}
const WITH_FT = !HALF || HALF.includes('operate')

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_SRC = join(UI, 'probe', 'menustop-api.ts')
const STUB_API = join(UI, 'probe', '__menustop-api.ts')
/** [window (probe/sizes.mjs), the size class it must come out as]. 700×800 is below any supported screen — the xs
 *  layout lives only in a window dragged that small (no supported screen reaches xs at the app's 100 %). */
const SIZES = [[offMatrix(700, 800), 'xs'], [QHD, 'xl']]
// RTTY stands for the digital board frames (step six of the redesign): its Stop TX is the shared strip's, under its own
// radio line's band menu.
const SCREENS = ['logbook', 'operate', 'rtty']
/** [name, the trigger's selector]: Help is on every screen; the band pill only where the screen draws it. */
const MENUS = [['Help', `button.theme-chip[title="Help"]`], ['band', 'button.freq-channel']]
const LOCK = 'body { pointer-events: none !important } [data-radix-popper-content-wrapper] { pointer-events: auto !important }'
const OVER_ALL = '[data-radix-popper-content-wrapper] { position: fixed !important; inset: 0 !important; transform: none !important; translate: none !important } [data-radix-popper-content-wrapper] > [role="menu"] { width: 100vw; height: 100vh; max-height: none !important }'
const STOP = '.op-btn.stop'
/** The buttons of the two menus that open over the stop controls (checks 7 and 8): [name, selector]. The
 *  band menu's button is BandMenu.tsx's own, on every screen. */
const OVER_MENUS = [['More modes', 'button.rl-more-modes'], ['band', 'button.band-menu-trigger']]
const OVER_SEL = OVER_MENUS.map(([, sel]) => sel).join(', ')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The centre of the first visible element matching `sel`, or null. */
const centre = (sel) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)
  if (!el) return null
  const q = el.getBoundingClientRect()
  return [q.left + q.width / 2, q.top + q.height / 2]
})()`
/** A point of the visible Stop TX that is the topmost thing where it stands, searched on a 9 × 5 grid. */
const STOP_POINT = `(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(STOP)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)
  if (!b) return null
  const q = b.getBoundingClientRect()
  for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) {
    const x = q.left + (q.width * i) / 10, y = q.top + (q.height * j) / 6
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
    const t = document.elementFromPoint(x, y)
    if (t && (t === b || b.contains(t))) return [x, y]
  }
  return 'covered'
})()`

/** The visible Stop TX's centre and a 9 × 5 grid across it: how many of those points it is the topmost thing at. */
const WHOLE = `(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(STOP)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)
  if (!b) return null
  const q = b.getBoundingClientRect()
  const pts = [[q.left + q.width / 2, q.top + q.height / 2]]
  for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) pts.push([q.left + (q.width * i) / 10, q.top + (q.height * j) / 6])
  const own = pts.filter(([x, y]) => { const t = document.elementFromPoint(x, y); return t != null && (t === b || b.contains(t)) }).length
  return { own, of: pts.length, centre: pts[0] }
})()`

const realSrc = await readFile(REAL_API, 'utf8')
const stubSrc = await readFile(STUB_SRC, 'utf8')
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode =
  stubSrc +
  `\nexport * from ${JSON.stringify(REAL_API)}\n` +
  names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return [] }`).join('\n')
const swap = {
  name: 'menustop-probe-api',
  enforce: 'pre',
  async resolveId(source, importer, opts) {
    if (opts?.scan) return null
    if (source === STUB_API) return STUB_API
    if (!importer || importer === STUB_API || !/api(\.ts)?$/.test(source)) return null
    const r = await this.resolve(source, importer, { ...opts, skipSelf: true })
    return r && r.id.split('?')[0] === REAL_API ? STUB_API : null
  },
  load(id) {
    return id === STUB_API ? stubCode : null
  },
}

const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-menustop-probe-'))
const server = await createServer({
  root: UI,
  configFile: join(UI, 'vite.config.ts'),
  cacheDir,
  logLevel: 'warn',
  plugins: [swap],
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

/** One case: open `menu` on `screen` at `size` with a real click, then one real click on Stop TX. `plant` is
 *  null, 'lock' (the modal menu's pointer lock) or 'cover' (the menu over the whole window). */
async function run([win], screen, [, trigger], plant) {
  const style = (css) => `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  const click = async ([x, y]) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(win))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.features.wizardSeen', '1'); localStorage.setItem('nexus.shell.movedSeen', '1'); localStorage.setItem('nexus.shell.osnSeen', '1'); localStorage.setItem('nexus.shell.lookSeen', '1'); localStorage.setItem('nexus-ui-scale-mode', '100'); localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true } })); 1`)
    await call('Page.navigate', { url: `${origin}/#${screen}` })
    if (!(await until(`(${STOP_POINT}) != null && document.documentElement.getAttribute('data-viewport') != null`))) return { error: 'Stop TX never drew' }
    await sleep(800)
    const vp = await evaluate(`document.documentElement.getAttribute('data-viewport')`)
    const at = await evaluate(centre(trigger))
    if (!at) return { vp, absent: true }
    await click(at)
    const opened = await until(`document.querySelector('[role="menu"]') != null`, 20)
    if (!opened) return { vp, error: 'the menu did not open' }
    await sleep(300)
    if (plant === 'cover') {
      await evaluate(style(OVER_ALL))
      await sleep(200)
    }
    const found = await evaluate(STOP_POINT)
    if (found == null) return { vp, opened: true, error: 'Stop TX is gone with the menu open' }
    // Where the menu and the button stand, and what is on top of the button's centre: printed for a red, and the
    // centre is where a covered button is clicked, so the red also says what that click did.
    const boxes = await evaluate(`(() => {
      const box = (el) => { if (!el) return null; const q = el.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(Math.round) }
      const b = [...document.querySelectorAll(${JSON.stringify(STOP)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)
      const q = b.getBoundingClientRect()
      const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)
      return { stop: box(b), menu: box(document.querySelector('[role="menu"]')), onTop: top ? top.className || top.tagName : null, mid: [q.left + q.width / 2, q.top + q.height / 2] }
    })()`)
    const covered = found === 'covered'
    // The band menu (checks 7 and 8) may cover every point of Stop TX: then it is held to dropping below its button,
    // Esc must close it, and Stop TX must then be on top at its centre and every grid point and stop on one click.
    const over = plant ? null : await evaluate(OVER)
    if (covered && over) {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await sleep(400)
      const escClosed = await evaluate(`document.querySelector('[role="menu"]') == null`)
      const back = await evaluate(WHOLE)
      const before = await evaluate('window.__probeHalts()')
      if (back) await click(back.centre)
      await sleep(500)
      return { vp, opened: true, covered, over, stop: boxes.stop, menu: boxes.menu, escClosed, back, afterHalts: (await evaluate('window.__probeHalts()')) - before }
    }
    const point = covered ? boxes.mid : found
    if (plant === 'lock') await evaluate(style(LOCK))
    const before = await evaluate('window.__probeHalts()')
    await click(point)
    await sleep(500)
    return {
      vp,
      opened: true,
      covered,
      over,
      ...(covered ? { stop: boxes.stop, menu: boxes.menu, onTop: boxes.onTop } : {}),
      point: point.map(Math.round),
      halts: (await evaluate('window.__probeHalts()')) - before,
      closed: await evaluate(`document.querySelector('[role="menu"]') == null`),
      focusOnStop: await evaluate(`document.activeElement != null && document.activeElement.matches(${JSON.stringify(STOP)})`),
    }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}


/** COVERAGE: the sizes and the screen of checks 4 and 5. */
const COVER_SIZES = [BELOW_FLOOR, FHD, QHD]
/** MENUSTOP_COVER=operate,cw runs checks 4 to 6 on those screens alone, for working on one: such a run never says PASS. */
const PART = process.env.MENUSTOP_COVER ? process.env.MENUSTOP_COVER.split(',') : null
const COVER_SCREENS = ALL_COVER_SCREENS.filter((s) => (!HALF || HALF.includes(s)) && (!PART || PART.includes(s)))
/** THE SIMPLE LAYOUT'S ROWS OF CHECK 4 (src/features/layout.ts): FT, CW and Phone at the two sizes Simple is designed
 *  for, every menu and popover AND every Simple sheet (each `[data-sheet-button]`: ⋯ Radio, ⚙, the strip's ⋯, Tx ▴). */
const SIMPLE_COVER_SIZES = [{ w: 1280, h: 720, scale: 1, name: '1280×720 Simple' }, { w: 1366, h: 768, scale: 1, name: '1366×768 Simple' }]
const SIMPLE_COVER_SCREENS = ['operate', 'cw', 'phone']
/** FT at 1366×768 too: where the band menu was reported standing under Stop TX. The Needed section too: its board
 *  stands in a wider frame from 1920 (the detail column beside it), so the floor and the wide sizes differ. */
const sizesOf = (screen) => (screen === 'operate' || screen === 'needed' ? [BELOW_FLOOR, FLOOR, FHD, QHD] : COVER_SIZES)
/** What an operator can open over a screen: a menu, a popover, the ⊞ Panels sheet, the map bar's Layers ▾ list (a
 *  plain box, no role; the Needed section draws its map from 2560 wide). */
const OVERLAYS = '[role="menu"], [role="dialog"], [role="group"].panels-menu-pop, .map-bar-layers-pop'
/** CHECK 6: the items of every open overlay that stand under a stop control's box. An item is anything the overlay
 *  offers (a menu's rows, a popover's controls), taken as the part of it in sight: cut to the window and to every
 *  ancestor that clips it, so a row scrolled out of a capped menu is not one. Half a px of tolerance: boxes that only
 *  touch do not meet. */
const SEEN = `const seen = (el) => {
    const q = el.getBoundingClientRect()
    if (q.width <= 0 || q.height <= 0) return null
    const b = { l: Math.max(q.left, 0), t: Math.max(q.top, 0), r: Math.min(q.right, innerWidth), b: Math.min(q.bottom, innerHeight) }
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      const c = p.getBoundingClientRect()
      b.l = Math.max(b.l, c.left); b.t = Math.max(b.t, c.top); b.r = Math.min(b.r, c.right); b.b = Math.min(b.b, c.bottom)
    }
    return b.r - b.l > 0.5 && b.b - b.t > 0.5 ? b : null
  }
  const stops = [...document.querySelectorAll('[data-stop-control]')].filter((e) => e.closest('[hidden]') == null).map((e) => [e, seen(e)]).filter(([, b]) => b)`
const UNDER = `(() => {
  const ITEM = '[role^="menuitem"], [role="option"], button, input, select, textarea, a[href], label'
  ${SEEN}
  const out = []
  for (const o of document.querySelectorAll(${JSON.stringify(OVERLAYS)})) {
    if (o.closest('[hidden]') != null) continue
    for (const it of o.querySelectorAll(ITEM)) {
      const b = seen(it)
      if (!b) continue
      for (const [s, q] of stops) {
        if (o.contains(s)) continue
        if (b.l < q.r - 0.5 && b.r > q.l + 0.5 && b.t < q.b - 0.5 && b.b > q.t + 0.5)
          out.push({ item: (it.getAttribute('aria-label') || it.textContent || it.className || it.tagName).trim().replace(/\s+/g, ' ').slice(0, 40), stop: s.getAttribute('data-stop-control'), box: [b.l, b.t, b.r - b.l, b.b - b.t].map(Math.round), stopBox: [q.l, q.t, q.r - q.l, q.b - q.t].map(Math.round) })
      }
    }
  }
  return out
})()`
/** The fit's GAP (ui/src/components/ui/menuClear.ts): the clear space a menu and its pointer keep from a stop control. */
const GAP = 4
/** CHECK 6b: every menu pointer drawn, against every stop control's box grown by GAP. The pointer is a span turned
 *  about the middle of its left edge (its foot) and clipped to the triangle foot-top, tip, foot-bottom (styles.css):
 *  that triangle is rebuilt from the span's laid-out box and computed turn, and its box is what is measured. The
 *  triangle must lie inside the span's own window box, or it was read wrong: that is a red too. Half a px of
 *  tolerance, as check 6. */
const POINTERS = `(() => {
  ${SEEN}
  const turn = (v) => {
    const m = /^(-?[0-9.e+-]+)(deg|rad|grad|turn)$/.exec(String(v).trim())
    if (!m) return 0
    const n = parseFloat(m[1])
    return m[2] === 'deg' ? (n * Math.PI) / 180 : m[2] === 'grad' ? (n * Math.PI) / 200 : m[2] === 'turn' ? n * 2 * Math.PI : n
  }
  const out = { pointers: 0, near: [], misread: [] }
  for (const p of document.querySelectorAll('.ui-menu-pointer')) {
    if (p.closest('[hidden]') != null || !p.offsetParent || p.offsetWidth <= 0) continue
    out.pointers += 1
    const home = p.offsetParent.getBoundingClientRect()
    const w = p.offsetWidth, h = p.offsetHeight, a = turn(getComputedStyle(p).rotate)
    const fx = home.left + p.offsetParent.clientLeft + p.offsetLeft, fy = home.top + p.offsetParent.clientTop + p.offsetTop + h / 2
    const pt = ([x, y]) => [fx + x * Math.cos(a) - y * Math.sin(a), fy + x * Math.sin(a) + y * Math.cos(a)]
    const tri = [pt([0, -h / 2]), pt([w, 0]), pt([0, h / 2])]
    const b = { l: Math.min(...tri.map((v) => v[0])), t: Math.min(...tri.map((v) => v[1])), r: Math.max(...tri.map((v) => v[0])), b: Math.max(...tri.map((v) => v[1])) }
    const q = p.getBoundingClientRect()
    if (b.l < q.left - 1 || b.t < q.top - 1 || b.r > q.right + 1 || b.b > q.bottom + 1) out.misread.push({ tri: [b.l, b.t, b.r, b.b].map(Math.round), box: [q.left, q.top, q.right, q.bottom].map(Math.round) })
    for (const [s, k] of stops) {
      if (b.l < k.r + ${GAP} - 0.5 && b.r > k.l - ${GAP} + 0.5 && b.t < k.b + ${GAP} - 0.5 && b.b > k.t - ${GAP} + 0.5)
        out.near.push({ stop: s.getAttribute('data-stop-control'), box: [b.l, b.t, b.r - b.l, b.b - b.t].map(Math.round), stopBox: [k.l, k.t, k.r - k.l, k.b - k.t].map(Math.round) })
    }
  }
  return out
})()`
/** CHECKS 7 AND 8: the open menu marked `data-over-stops`, if any — which of the two exempt buttons opened it (null
 *  for any other), the side and place Radix gave it, and what the fit wrote. Null when none is open. */
const OVER = `(() => {
  const m = document.querySelector('[role="menu"][data-over-stops]')
  if (!m) return null
  const w = m.parentElement
  const id = m.getAttribute('aria-labelledby')
  const t = id ? document.getElementById(id) : null
  return {
    exempt: t == null ? null : (${JSON.stringify(OVER_MENUS)}.find(([, sel]) => t.matches(sel)) ?? [null])[0],
    side: m.getAttribute('data-side'),
    below: t != null && m.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 0.5,
    translate: (w?.style.translate || '') + (m.style.translate || ''),
    pointer: document.querySelector('.ui-menu-pointer') != null,
  }
})()`
/** The reds of checks 7 and 8 for an open menu that opens over the stops (OVER's answer); none for FT's mode menu or a
 *  band menu dropped as the ruling says. */
const overReds = (o) => {
  if (!o.exempt) return [`a menu that is neither FT's mode menu nor a band menu (${OVER_SEL}) opens over the stop controls`]
  const red = []
  if (o.side !== 'bottom') red.push(`it opened on its button's ${o.side} side, not below`)
  if (!o.below) red.push('its top is not under its button')
  if (o.translate) red.push(`the fit moved it (${o.translate})`)
  if (o.pointer) red.push('it carries a pointer')
  return red
}

/** Every visible stop control against the 90 % rule: the share of a 9 × 5 grid across its visible part that is
 *  its own, the topmost thing there, and whether its centre is. */
const COVERAGE = `(() => {
  return [...document.querySelectorAll('[data-stop-control]')]
    .filter((e) => {
      // On screen: a stop control scrolled out of the window is not one an overlay can cover.
      const q = e.getBoundingClientRect()
      return q.width > 0 && e.closest('[hidden]') == null && q.right > 0 && q.bottom > 0 && q.left < innerWidth && q.top < innerHeight
    })
    .map((b) => {
      const q = b.getBoundingClientRect()
      const l = Math.max(q.left, 0), t = Math.max(q.top, 0), r = Math.min(q.right, innerWidth), btm = Math.min(q.bottom, innerHeight)
      const at = (x, y) => {
        const top = document.elementFromPoint(x, y)
        return top != null && (top === b || b.contains(top))
      }
      let own = 0, n = 0
      for (let j = 1; j <= 5; j++) for (let i = 1; i <= 9; i++) {
        n += 1; own += at(l + ((r - l) * i) / 10, t + ((btm - t) * j) / 6) ? 1 : 0
      }
      return { stop: b.getAttribute('data-stop-control'), box: [q.left, q.top, q.width, q.height].map(Math.round),
        own: Math.round((own / n) * 100), centre: at((l + r) / 2, (t + btm) / 2) }
    })
})()`
/** The menu and popover triggers on screen, by their names. The global bar's areas are not among them: a click on an
 *  area opens that area (its list of sections opens from the keyboard), and areamenu-probe holds that list off the
 *  stop controls. */
const TRIGGERS = `[...document.querySelectorAll('[aria-haspopup]:not([aria-haspopup="false"]), [data-sheet-button]')]
  .filter((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null && !e.disabled && !e.closest('.shell-areas'))`
/** Clear by the rule: centre its own and at least 90 % of the grid. */
const clear = (s) => s.centre && s.own >= 90

/** One coverage case on Operate at `win`: open trigger number `k` (or, with `plant`, Help's menu and plant it over
 *  the left 40 % of Stop TX) and measure. `plant` is null, 'part' (checks 5's and 6's control), 'overstops' (the
 *  part plant with that menu marked as opening over the stops: checks 7 and 8's control), or 'pointer':
 *  that menu left where it stands and a pointer planted beside it over the left of Stop TX (check 6b's control). */
async function cover(win, k, plant, screen = 'operate', simple = false) {
  const style = (css) => `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  const click = async ([x, y]) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(win))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.features.wizardSeen', '1'); localStorage.setItem('nexus.shell.movedSeen', '1'); localStorage.setItem('nexus.shell.osnSeen', '1'); localStorage.setItem('nexus.shell.lookSeen', '1'); localStorage.setItem('nexus-ui-scale-mode', '100'); localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true } })); 1`)
    if (simple) await evaluate(`localStorage.setItem('nexus-layout', 'simple'); localStorage.setItem('nexus-ui-scale-mode-simple', '100'); 1`)
    await call('Page.navigate', { url: `${origin}/#${screen}` })
    if (!(await until(`(${STOP_POINT}) != null && document.documentElement.getAttribute('data-viewport') != null`))) return { error: 'Stop TX never drew' }
    await sleep(800)
    // Every Needed board's filter bar is opened first, so the menus in it (Countries) are among the triggers.
    await evaluate(`(() => { for (const b of document.querySelectorAll('.np-filter-toggle')) if (b.getBoundingClientRect().width > 0 && b.closest('[hidden]') == null && b.getAttribute('aria-expanded') !== 'true') b.click(); return 1 })()`)
    await sleep(500)
    const names = await evaluate(`${TRIGGERS}.map((e) => (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || e.className).trim().slice(0, 40))`)
    // The plant's menu is one that keeps clear of the stops: Help, never a band menu, which opens over them by the
    // ruling (check 7).
    const sel = plant ? `[...document.querySelectorAll('button.theme-chip[title="Help"]')].filter((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null && !e.disabled)` : TRIGGERS
    // The trigger is brought into sight first, the way the operator does it: by scrolling, not by scrollIntoView or
    // focus(). FT's TX strip is sticky (only its first line, with Stop TX, is parked at the window's foot), so a
    // scrollIntoView from the top measures the parked strip and lands short. Each scroll container the trigger sits in,
    // innermost first, is stepped from its top to its end, a frame at each step, until the trigger is wholly in the
    // window and the topmost thing at its centre; it is clicked there.
    const at = await evaluate(`(async () => {
      const e = ${sel}[${plant ? 0 : k}]
      if (!e) return null
      const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
      const seen = () => {
        const q = e.getBoundingClientRect()
        if (q.width <= 0 || q.top < 0 || q.left < 0 || q.bottom > innerHeight || q.right > innerWidth) return null
        const x = q.left + q.width / 2, y = q.top + q.height / 2
        const t = document.elementFromPoint(x, y)
        return t != null && (t === e || e.contains(t)) ? [x, y] : null
      }
      let point = seen()
      for (let n = e.parentElement; !point && n; n = n.parentElement) {
        const oy = getComputedStyle(n).overflowY
        if (!/auto|scroll/.test(oy) || n.scrollHeight <= n.clientHeight) continue
        const max = n.scrollHeight - n.clientHeight
        for (let y = 0; !point && y <= max + 8; y += 8) {
          n.scrollTop = Math.min(y, max)
          await frame()
          point = seen()
        }
      }
      return { point, onTop: point != null, countries: e.matches('[data-testid="needed-countries"]') }
    })()`)
    await sleep(300)
    if (!at) return { names, absent: true }
    if (!at.onTop) return { names, name: names[k], unreachable: true }
    await click(at.point)
    await sleep(500)
    const opened = await evaluate(`document.querySelector(${JSON.stringify(OVERLAYS)}) != null`)
    if (plant === 'pointer') {
      if (!opened) return { names, error: 'the plant\'s menu did not open' }
      // A pointer of the fit's size, its foot 2 px inside Stop TX's left edge at its middle, pointing right: a span of
      // its own in the menu's wrapper, which the fit never touches.
      const planted = await evaluate(`(() => {
        const b = [...document.querySelectorAll(${JSON.stringify(STOP)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)
        const w = document.querySelector('[data-radix-popper-content-wrapper]')
        if (!b || !w) return false
        const q = b.getBoundingClientRect(), home = w.getBoundingClientRect()
        const p = document.createElement('span')
        p.className = 'ui-menu-pointer'
        p.setAttribute('aria-hidden', 'true')
        p.style.cssText = 'left: ' + (q.left + 2 - home.left) + 'px; top: ' + (q.top + q.height / 2 - 8 - home.top) + 'px; width: 12px; height: 16px; rotate: 0rad'
        w.appendChild(p)
        return true
      })()`)
      if (!planted) return { names, error: 'no Stop TX or no menu wrapper to plant a pointer in' }
      await sleep(400)
      return { names, pointers: await evaluate(POINTERS) }
    }
    if (plant) {
      if (!opened) return { names, error: 'the plant\'s menu did not open' }
      if (plant === 'overstops') await evaluate(`(() => { document.querySelector('[role="menu"]').setAttribute('data-over-stops', ''); return 1 })()`)
      // The open menu, moved over the left 40 % of Stop TX (and 4 px round it), its centre left free.
      const box = await evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(STOP)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null); const q = b.getBoundingClientRect(); return [q.left, q.top, q.width, q.height] })()`)
      const [l, t, w, h] = box
      await evaluate(style(`[data-radix-popper-content-wrapper] { position: fixed !important; left: ${l - 4}px !important; top: ${t - 4}px !important; width: ${w * 0.4 + 4}px !important; height: ${h + 8}px !important; min-width: 0 !important; transform: none !important; translate: none !important; overflow: hidden !important } [data-radix-popper-content-wrapper] > [role="menu"] { width: 100% !important; height: 100% !important; min-width: 0 !important; max-height: none !important; overflow: hidden !important; translate: none !important }`))
      await sleep(400)
      const stops = await evaluate(COVERAGE)
      const under = await evaluate(UNDER)
      if (plant === 'overstops') return { names, stops, under, over: await evaluate(OVER) }
      return { names, stops, under }
    }
    // A MODAL DIALOG (the transmit meters' larger view, say) covers the screen and Stop TX with it: nothing is drawn
    // through it, so nothing is held about the stops while it is open; Esc must close it, and then every stop control
    // must be clear.
    const modal = await evaluate(`!!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') || document.body.style.pointerEvents === 'none'`)
    if (modal) {
      const open = await evaluate(COVERAGE)
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await sleep(500)
      const closed = !(await evaluate(`!!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') || document.body.style.pointerEvents === 'none'`))
      return { names, name: names[k], opened, modal, open, closed, stops: await evaluate(COVERAGE) }
    }
    return { names, name: names[k], opened, countries: at.countries, over: await evaluate(OVER), stops: await evaluate(COVERAGE), under: await evaluate(UNDER), pointers: await evaluate(POINTERS) }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** CHECK 9: THE MENUS THAT OPEN FROM A ROW OR A CHIP (a call row's right-click menu, a band chip's Hide menu). Their
 *  button is a span the row draws only while its menu is open, and the fit measures that button: one of no width is
 *  skipped, and the menu is left where Radix put it. So the row or the chip is stood just above Stop TX, at its left
 *  (planted: a row the list scrolled there, a chip whose bar wrapped there), the menu is opened by a REAL right-click
 *  on it, and checks 4 and 6 are held: Stop TX clear by the 90 % rule, and no item of the menu under a stop control.
 *  `kind` is 'row' (Band Activity's, with heard decodes pushed in) or 'chip' (the first band chip on screen). */
const ANCHORED = {
  row: { screen: 'operate', host: `.operate-decodes .decode-row[aria-haspopup="menu"]`, cell: '.decode-msg', menu: '[role="menu"].call-row-menu' },
  // The band buttons' grid clips them, and the scope stands over the place they are planted: lifted out of the one and
  // the other hidden, the planted chip is shown whole (`unclip`), so check 9b can let go anywhere on it.
  chip: { screen: 'phone', host: `.rw-band, button.band-chip-counted`, cell: null, menu: '[role="menu"].band-hide-menu', unclip: true },
  // ATU's menu opens from a span over the button's box, offered only while the radio reports its tuner in line and its
  // path can switch it out (pushed in): the strip's ATU on FT, and the shared strip's on Phone. A menu moved over ATU
  // itself is red here too: the release of the right-click picks its item, the app's stub answers that with no
  // snapshot, and the menu is never found open.
  atu: { screen: 'operate', host: `button.op-btn.atu.on`, cell: null, menu: '[role="menu"][aria-label="ATU options"]', tuner: true },
  'atu-phone': { screen: 'phone', host: `button.op-btn.atu.on`, cell: null, menu: '[role="menu"][aria-label="ATU options"]', tuner: true },
}
const ANCHOR_SIZES = [FLOOR, FHD, QHD]
const HEARD = ['W1AW', 'TN8GD', 'KC4WQ', 'NM3B', 'K0PT', 'KB2DJJ'].map((from, i) => ({ from, snr: 10 - i, dtSec: 0.1, freqHz: 300 + i * 60,
  message: `CQ ${from} EM28`, isCq: true, directedToMe: false, worked: false, country: 'United States', tier: 'FT8', rv: 0 }))
/** The points of the host let go at in check 9b: 1 px inside its top edge, its middle, 1 px inside its foot (of the part
 *  of it on top in the column its menu lines up with). */
const RELEASE_AT = [0, 0.5, 1]
async function anchored(win, kind, place = 'stop') {
  const { screen, host, cell, menu, tuner, unclip } = ANCHORED[kind]
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(win))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.features.wizardSeen', '1'); localStorage.setItem('nexus.shell.movedSeen', '1'); localStorage.setItem('nexus.shell.osnSeen', '1'); localStorage.setItem('nexus.shell.lookSeen', '1'); localStorage.setItem('nexus-ui-scale-mode', '100'); 1`)
    await call('Page.navigate', { url: `${origin}/#${screen}` })
    if (!(await until(`(${STOP_POINT}) != null && document.documentElement.getAttribute('data-viewport') != null`))) return { error: 'Stop TX never drew' }
    await sleep(800)
    if (kind === 'row') await evaluate(`window.__push({ recentDecodes: ${JSON.stringify(HEARD)} })`)
    if (tuner) await evaluate(`window.__push({ radio: { ...window.__snapshot().radio, atu: true, atuSwitchOut: true } })`)
    const pick = `[...document.querySelectorAll(${JSON.stringify(host)})].find((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)`
    if (!(await until(`!!${pick}`, 20))) return { error: `no ${kind} on ${screen} (${host})` }
    // Stood just above Stop TX, on top of what is there, with the cell the menu opens from (a row's message, where its
    // menu's button is drawn; a chip's own box) at Stop TX's left: where its menu, opened below it, meets Stop TX.
    const at = await evaluate(`(() => {
      const e = ${pick}
      const b = [...document.querySelectorAll(${JSON.stringify(STOP)})].find((x) => x.getBoundingClientRect().width > 0 && x.closest('[hidden]') == null)
      const h = e.getBoundingClientRect()
      const into = (${JSON.stringify(cell)} ? e.querySelector(${JSON.stringify(cell)}).getBoundingClientRect().left : h.left) - h.left
      // Placed again from where Stop TX then stands (a button lifted out of Stop TX's own strip, ATU, lets it move) and
      // from where it then stands itself (a fixed box inside a transformed one is placed from that box, not the window).
      // At the foot (check 9b alone): at the window's left, as near its foot as it is on top (a bar along the foot
      // stands over anything planted under it), clear of every stop.
      const foot = ${JSON.stringify(place)} === 'foot'
      if (${!!unclip}) for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) p.style.cssText += '; overflow: visible !important; contain: none !important'
      let q = b.getBoundingClientRect()
      const plant = (wantX, wantY) => {
        let fx = 0, fy = 0
        for (let i = 0; i < 4; i++) {
          e.style.cssText += '; position: fixed !important; left: ' + (wantX() + fx) + 'px !important; top: ' + (wantY() + fy) + 'px !important; width: ' + h.width + 'px !important; height: ' + h.height + 'px !important; z-index: 2 !important; margin: 0 !important; transition: none !important'
          const g = e.getBoundingClientRect()
          q = b.getBoundingClientRect()
          fx += wantX() - g.left
          fy += wantY() - g.top
        }
      }
      const mine = (x, y) => { const t = document.elementFromPoint(x, y); return t != null && (t === e || e.contains(t)) }
      const cellX = () => (${JSON.stringify(cell)} ? e.querySelector(${JSON.stringify(cell)}).getBoundingClientRect().left : e.getBoundingClientRect().left) + 6
      if (!foot) plant(() => q.left - into, () => q.top - h.height - 2)
      else for (let up = 4; up < 400; up += 6) {
        plant(() => 16, () => innerHeight - h.height - up)
        const g = e.getBoundingClientRect()
        if (mine(cellX(), g.top + g.height / 2)) break
      }
      // Lifted out of what stands over it there (\`unclip\`): the boxes drawn over it are hidden (never one holding a stop
      // control), not the chip.
      if (${!!unclip}) {
        e.style.cssText += '; visibility: visible !important'
        const g = e.getBoundingClientRect()
        for (let yy = Math.ceil(g.top); yy < g.bottom; yy += 1) {
          const u = document.elementFromPoint(cellX(), yy)
          if (u && u !== e && !e.contains(u) && !u.contains(e) && !u.querySelector('[data-stop-control]')) u.style.cssText += '; visibility: hidden !important'
        }
      }
      const r = e.getBoundingClientRect()
      const x = r.left + Math.min(12, r.width / 2), y = r.top + r.height / 2
      const t = document.elementFromPoint(x, y)
      // Printed with the result: the part of the host's height on top in its cell's column (an ancestor may clip it).
      const rx = cellX()
      let first = null, last = null
      for (let yy = Math.ceil(r.top); yy < r.bottom; yy += 0.5) if (mine(rx, yy)) { first ??= yy; last = yy }
      const what = (yy) => { const u = document.elementFromPoint(rx, yy); return u ? (u.className || u.tagName) + '' : null }
      const meets = [...document.querySelectorAll('[data-stop-control]')].some((s) => { const k = s.getBoundingClientRect(); return k.width > 0 && k.left < r.right && k.right > r.left && k.top < r.bottom && k.bottom > r.top })
      return { point: [x, y], onTop: t != null && (t === e || e.contains(t)), meets, host: [r.left, r.top, r.width, r.height].map(Math.round), stop: [q.left, q.top, q.width, q.height].map(Math.round),
        column: { x: rx, first, last, aboveIt: what(r.top + 0.5), belowIt: what(r.bottom - 0.5) }, below: innerHeight - r.bottom }
    })()`)
    if (place === 'foot' && at.meets) return { error: `the ${kind} stood at the window's foot meets a stop control`, at }
    if (!at.onTop) return { error: `the ${kind} stood ${place === 'foot' ? "at the window's foot" : 'over Stop TX'} is not on top where it is right-clicked`, at }
    const [x, y] = at.point
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 })
    if (!(await until(`document.querySelector(${JSON.stringify(menu)}) != null`, 20))) return { error: `the ${kind}'s menu did not open on a right-click`, at }
    await sleep(600)
    const placed = await evaluate(`(() => { const m = document.querySelector(${JSON.stringify(menu)}); const q = m.getBoundingClientRect(); const id = m.getAttribute('aria-labelledby'); const t = id ? document.getElementById(id) : null; const k = t?.getBoundingClientRect()
      return { menu: [q.left, q.top, q.width, q.height].map(Math.round), button: k ? [k.left, k.top, k.width, k.height].map(Math.round) : null, name: m.getAttribute('aria-label'), translate: m.parentElement?.style.translate || '' } })()`)
    const stops = await evaluate(COVERAGE)
    const under = await evaluate(UNDER)
    // Check 9b: closed with Esc, opened again by a right-click held and let go at the same point, at each height.
    const released = []
    // At the foot Radix must have stood the menu above the host, or the case shows nothing.
    if (place === 'foot' && !(placed.menu[1] + placed.menu[3] <= at.host[1] + at.host[3] / 2)) return { error: `the ${kind}'s menu did not open above it at the window's foot`, at, placed }
    const esc = async () => {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      return until(`document.querySelector('[role="menu"]') == null`, 20)
    }
    if (!(await esc())) return { error: `the ${kind}'s menu did not close on Esc`, at }
    // The column let go in: the menu's own left as it opened (where it lines up), inside the host, and the part of the
    // host's height on top there.
    const rx = Math.min(Math.max(placed.menu[0] + 4, at.host[0] + 1), at.host[0] + at.host[2] - 1)
    const { first, last } = await evaluate(`(() => { const e = ${pick}; const r = e.getBoundingClientRect(); let first = null, last = null
      for (let y = Math.ceil(r.top); y < r.bottom; y += 0.5) { const t = document.elementFromPoint(${rx}, y); if (t && (t === e || e.contains(t))) { first ??= y; last = y } }
      return { first, last } })()`)
    if (first == null || last - first < 4) return { error: `the ${kind} is not on top in the column its menu lines up with (x ${rx})`, at, placed }
    for (const f of RELEASE_AT) {
      if (released.length && !(await esc())) return { error: `the ${kind}'s menu did not close on Esc`, at }
      const ry = f === 0.5 ? (first + last) / 2 : f < 0.5 ? first + 1 : last - 1
      const ok = await evaluate(`(() => { const e = ${pick}; const t = document.elementFromPoint(${rx}, ${ry}); window.__picked = 0
        if (!window.__pickCount) { window.__pickCount = true; document.addEventListener('menu.itemSelect', () => { window.__picked += 1 }, true) }
        return t != null && (t === e || e.contains(t)) })()`)
      if (!ok) {
        released.push({ at: f, point: [rx, ry], skipped: 'the host is not on top there' })
        continue
      }
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rx, y: ry })
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: rx, y: ry, button: 'right', clickCount: 1 })
      await sleep(150)
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rx, y: ry, button: 'right', clickCount: 1 })
      await sleep(500)
      released.push({ at: f, point: [rx, ry], ...(await evaluate(`(() => { const m = document.querySelector(${JSON.stringify(menu)}); const t = document.elementFromPoint(${rx}, ${ry})
        const q = m?.getBoundingClientRect()
        return { open: m != null, menus: document.querySelectorAll('[role="menu"]').length, picked: window.__picked, over: t?.closest('[role="menu"]') != null, menu: q ? [q.left, q.top, q.width, q.height].map(Math.round) : null } })()`)) })
    }
    // Check 9b's control: the same right-click let go over an item of the menu (the pointer moved onto it while held)
    // must be counted as chosen, or the count could not see a release choose one.
    if (!(await esc())) return { error: `the ${kind}'s menu did not close on Esc`, at }
    const cy = (first + last) / 2
    await evaluate('window.__picked = 0')
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rx, y: cy })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: rx, y: cy, button: 'right', buttons: 2, clickCount: 1 })
    await sleep(500)
    const item = await evaluate(`(() => { const m = document.querySelector(${JSON.stringify(menu)}); const i = m && [...m.querySelectorAll('[role="menuitem"]:not([aria-haspopup]):not([data-disabled])')].find((x) => x.getBoundingClientRect().height > 0)
      if (!i) return null; const q = i.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2] })()`)
    let control = { item: null, picked: 0 }
    if (item) {
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: item[0], y: item[1], button: 'right', buttons: 2 })
      await sleep(100)
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: item[0], y: item[1], button: 'right', clickCount: 1 })
      await sleep(500)
      control = { item, picked: await evaluate('window.__picked') }
    } else await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rx, y: cy, button: 'right', clickCount: 1 })
    return { at, placed, stops, under, released, control }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

/** CHECK 10: THE RIGHT-CLICK MENU (src/components/TextMenu.tsx) on each stop control. With text highlighted, a
 *  right-click anywhere opens that menu at the pointer, so a right-click ON a stop control opens it there. On `screen`
 *  at `win`: highlight a plain text, then for every stop control on screen and on top at its centre, right-click that
 *  centre and measure what checks 4, 6 and 6b measure, and whether the pixel right-clicked is still the stop control's
 *  (so a click there reaches it); Esc closes the menu before the next. Then the control: the menu reopened on Stop TX
 *  and planted over the left 40 % of it (check 5's plant) must come out covered. */
async function rightClick(win, screen) {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => browser.call(method, params, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (expression, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      await sleep(200)
      const v = await evaluate(expression).catch(() => null)
      if (v) return v
    }
    return null
  }
  const right = async ([x, y]) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 })
  }
  const esc = async () => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await sleep(300)
  }
  const MENU = '[role="menu"].text-menu'
  // The highlight: the marked plain text, selected whole, as an operator drags across it.
  const HIGHLIGHT = `(() => { const el = document.querySelector('[data-rclick-text]'); const r = document.createRange(); r.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(r); return getSelection().toString().length > 0 })()`
  try {
    await call('Emulation.setDeviceMetricsOverride', metrics(win))
    await call('Page.navigate', { url: `${origin}/probe-blank` })
    await sleep(300)
    await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', 'dx'); localStorage.setItem('tempo-theme', 'dark'); localStorage.setItem('nexus.features.wizardSeen', '1'); localStorage.setItem('nexus.shell.movedSeen', '1'); localStorage.setItem('nexus.shell.osnSeen', '1'); localStorage.setItem('nexus.shell.lookSeen', '1'); localStorage.setItem('nexus-ui-scale-mode', '100'); localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true } })); 1`)
    await call('Page.navigate', { url: `${origin}/#${screen}` })
    if (!(await until(`(${STOP_POINT}) != null && document.documentElement.getAttribute('data-viewport') != null`))) return { error: 'Stop TX never drew' }
    await sleep(800)
    // A plain text on screen and on top, outside every control, to highlight.
    const text = await evaluate(`(() => {
      const w = document.createTreeWalker(document.querySelector('.app') || document.body, NodeFilter.SHOW_TEXT)
      for (let n; (n = w.nextNode());) {
        const el = n.parentElement
        if (n.textContent.trim().length < 4 || !el || el.closest('button, input, textarea, select, a, [role=menuitem], [role=button], [role=row], [data-stop-control]')) continue
        const q = el.getBoundingClientRect()
        if (q.width > 20 && q.height > 6 && q.top > 0 && q.bottom < innerHeight && document.elementFromPoint(q.left + 3, q.top + q.height / 2) === el) {
          el.setAttribute('data-rclick-text', '')
          return n.textContent.trim().slice(0, 30)
        }
      }
      return null
    })()`)
    if (!text) return { error: 'no plain text on screen to highlight' }
    // Every stop control on screen, by its centre, and whether it is the topmost thing there (one under another
    // overlay or scrolled out is not one an operator right-clicks).
    const stops = await evaluate(`[...document.querySelectorAll('[data-stop-control]')]
      .filter((e) => e.getBoundingClientRect().width > 0 && e.closest('[hidden]') == null)
      .map((e, i) => {
        e.setAttribute('data-rclick-stop', String(i))
        const q = e.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2
        const t = x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight ? document.elementFromPoint(x, y) : null
        return { i, stop: e.getAttribute('data-stop-control'), at: [x, y], onTop: t != null && (t === e || e.contains(t)), disabled: e.disabled === true }
      })`)
    const cases = []
    for (const s of stops) {
      if (!s.onTop) {
        cases.push({ ...s, skipped: true })
        continue
      }
      if (!(await evaluate(HIGHLIGHT))) return { text, cases, error: 'the text would not highlight' }
      await right(s.at)
      await sleep(400)
      const opened = await evaluate(`document.querySelector(${JSON.stringify(MENU)}) != null`)
      const own = await evaluate(`(() => { const e = document.querySelector('[data-rclick-stop="${s.i}"]'); const t = document.elementFromPoint(${s.at[0]}, ${s.at[1]}); return t != null && (t === e || e.contains(t)) })()`)
      const menu = opened ? await evaluate(`(() => { const q = document.querySelector(${JSON.stringify(MENU)}).getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(Math.round) })()`) : null
      cases.push({ ...s, at: s.at.map(Math.round), opened, own, menu, stops: await evaluate(COVERAGE), under: await evaluate(UNDER), pointers: await evaluate(POINTERS) })
      await esc()
      if (await evaluate(`document.querySelector(${JSON.stringify(MENU)}) != null`)) return { text, cases, error: `Esc did not close the right-click menu opened on ${s.stop}` }
    }
    // The control: the same menu, opened on Stop TX, planted over the left 40 % of it.
    const tx = stops.find((s) => s.stop === 'stop-tx' && s.onTop)
    let control = null
    if (tx) {
      await evaluate(HIGHLIGHT)
      await right(tx.at)
      await sleep(400)
      if (await evaluate(`document.querySelector(${JSON.stringify(MENU)}) != null`)) {
        const [l, t, w, h] = await evaluate(`(() => { const q = document.querySelector('[data-rclick-stop="${tx.i}"]').getBoundingClientRect(); return [q.left, q.top, q.width, q.height] })()`)
        await evaluate(`(() => { const s = document.createElement('style'); s.setAttribute('data-rclick-plant', ''); s.textContent = ${JSON.stringify(`[data-radix-popper-content-wrapper] { position: fixed !important; left: ${l - 4}px !important; top: ${t - 4}px !important; width: ${w * 0.4 + 4}px !important; height: ${h + 8}px !important; min-width: 0 !important; transform: none !important; translate: none !important; overflow: hidden !important } [data-radix-popper-content-wrapper] > [role="menu"] { width: 100% !important; height: 100% !important; min-width: 0 !important; max-height: none !important; overflow: hidden !important; translate: none !important }`)}; document.head.appendChild(s); return 1 })()`)
        await sleep(400)
        control = (await evaluate(COVERAGE)).find((s) => s.stop === 'stop-tx') ?? null
      }
    }
    // (check 11 runs after the control: take the control's planted style away and close its menu first)
    await evaluate(`document.querySelectorAll('style[data-rclick-plant]').forEach((s) => s.remove()); 1`)
    await esc()
    // CHECK 11 (see the header): the TEXT-BOX menu (Cut, Copy, Paste, Select all: four rows, taller than
    // check 10's one-row Copy menu), opened by a right-click in each of the three enabled text boxes nearest a stop
    // control, at the point of the box nearest that control. Nothing highlighted, so it is the box's menu.
    const boxes = []
    const near = await evaluate(`(() => {
      const stops = [...document.querySelectorAll('[data-stop-control]')].map((e) => e.getBoundingClientRect()).filter((q) => q.width > 0)
      const dist = (a, b) => Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom))
      const out = []
      ;[...document.querySelectorAll('input, textarea')].forEach((e, i) => {
        if (e.disabled || (e instanceof HTMLInputElement && !['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(e.type))) return
        const q = e.getBoundingClientRect()
        if (q.width < 8 || q.height < 8 || q.top < 0 || q.bottom > innerHeight || q.left < 0 || q.right > innerWidth) return
        let best = null
        for (const s of stops) { const d = dist(q, s); if (!best || d < best.d) best = { d, s } }
        if (!best) return
        const cx = best.s.left + best.s.width / 2, cy = best.s.top + best.s.height / 2
        // A number box draws its spin buttons at its right edge: aim at its text, the left half, never at them.
        const right = e.type === 'number' ? q.left + q.width / 2 : q.right - 4
        const x = Math.min(Math.max(cx, q.left + 4), right), y = Math.min(Math.max(cy, q.top + 4), q.bottom - 4)
        const t = document.elementFromPoint(x, y)
        if (t !== e) return
        e.setAttribute('data-rclick-box', String(i))
        out.push({ i, name: e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.name || e.className.slice(0, 40), d: Math.round(best.d), at: [x, y] })
      })
      return out.sort((a, b) => a.d - b.d).slice(0, 3)
    })()`)
    for (const b of near) {
      // The keyboard is taken out of the box the last menu closed back into (its Esc returns it there), as a
      // precaution: one diagnostic run once saw the next pointer move scroll the screen back to that box, so that a
      // point measured before the move was no longer this box when the right-click landed. No clean run has
      // reproduced it, on this branch or without it; the blur only keeps each box's case independent of the last.
      // Then this box is measured again, and once more with the pointer over the point; one out of sight (or under a
      // sticky strip) is scrolled to its scroller's middle, as an operator scrolls to it. The press lands only once
      // the point measured is the box's, and stays the box's with the pointer over it.
      await evaluate(`getSelection().removeAllRanges(); document.activeElement?.blur?.(); 1`)
      const aim = `(() => { const e = document.querySelector('[data-rclick-box="${b.i}"]'); const q = e.getBoundingClientRect(); const x = Math.min(Math.max(${b.at[0]}, q.left + 4), e.type === 'number' ? q.left + q.width / 2 : q.right - 4), y = Math.min(Math.max(q.top + q.height / 2, q.top + 4), q.bottom - 4); if (document.elementFromPoint(x, y) === e) return [x, y]; e.scrollIntoView({ block: 'center' }); return null })()`
      let at = null
      const tries = []
      for (let k = 0; k < 4; k++) {
        const was = at
        at = await evaluate(aim)
        tries.push(at && at.map(Math.round))
        if (at && was && at[0] === was[0] && at[1] === was[1]) break
        if (at) await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] })
        await sleep(300)
        if (k === 3) at = null
      }
      if (!at) {
        // What stands where the box should be, for the note.
        const over = await evaluate(`(() => { const e = document.querySelector('[data-rclick-box="${b.i}"]'); const q = e.getBoundingClientRect(); const p = ${JSON.stringify(tries.filter(Boolean).pop() ?? null)} ?? [q.left + Math.min(q.width / 2, 8), q.top + q.height / 2]; const o = document.elementFromPoint(p[0], p[1]); return { box: [q.left, q.top, q.width, q.height].map(Math.round), over: o === e ? 'the box itself' : o ? o.tagName.toLowerCase() + (o.className ? '.' + String(o.className).trim().split(/\\s+/).join('.') : '') : 'nothing' } })()`)
        boxes.push({ ...b, moved: true, over, tries, items: -1, stops: [], under: [], pointers: { near: [], misread: [] } })
        continue
      }
      b.at = at
      await right(b.at)
      await sleep(400)
      const items = await evaluate(`document.querySelector(${JSON.stringify(MENU)})?.querySelectorAll('[role="menuitem"]').length ?? 0`)
      const menu = items ? await evaluate(`(() => { const q = document.querySelector(${JSON.stringify(MENU)}).getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(Math.round) })()`) : null
      boxes.push({ ...b, at: b.at.map(Math.round), items, menu, stops: await evaluate(COVERAGE), under: await evaluate(UNDER), pointers: await evaluate(POINTERS) })
      await esc()
      if (await evaluate(`document.querySelector(${JSON.stringify(MENU)}) != null`)) return { text, cases, boxes, error: `Esc did not close the text-box menu opened in ${b.name}` }
    }
    return { text, cases, boxes, control }
  } finally {
    await browser.call('Target.closeTarget', { targetId })
  }
}

let code = 0
let ran = 0
try {
  for (const size of PART || !WITH_FT ? [] : SIZES) {
    for (const screen of SCREENS) {
      for (const menu of MENUS) {
        const tag = `${size[0].name} ${screen} ${menu[0]}`
        const r = await run(size, screen, menu, false)
        console.log(`menustop-probe: ${tag}: ${JSON.stringify(r)}`)
        if (r.error) {
          console.error(`menustop-probe: at ${tag} ${r.error}`)
          code = r.error === 'Stop TX never drew' ? 2 : code || 1
          continue
        }
        if (r.absent) {
          // Help is on every screen; only the band pill may be missing.
          if (menu[0] === 'Help') {
            console.error(`menustop-probe: RED at ${tag} — no Help button`)
            code = code || 1
          }
          continue
        }
        ran += 1
        const red = []
        if (r.vp !== size[1]) red.push(`the window came out ${r.vp}, not ${size[1]}`)
        // The band menu opens over the stops by the ruling: held to check 7 here, and where it covers all of Stop TX
        // that is a note, with Esc closing it, instead of checks 1 to 3.
        if (r.over) red.push(...overReds(r.over))
        if (r.over && r.covered) {
          if (!r.escClosed) red.push('Esc did not close the menu that covers Stop TX')
          if (!r.back || r.back.own !== r.back.of) red.push(`after Esc Stop TX is on top at ${r.back?.own ?? 0} of ${r.back?.of ?? '?'} points`)
          if (r.afterHalts !== 1) red.push(`after Esc one click on Stop TX stopped ${r.afterHalts} times, not once`)
          if (red.length) {
            console.error(`menustop-probe: RED at ${tag} — ${red.join('; ')}`)
            code = code || 1
          } else console.log(`menustop-probe: note, at ${tag} the ${r.over.exempt} menu drops below its button over all of Stop TX (the operator's ruling); Esc closed it, and Stop TX was on top and stopped on one click`)
          continue
        }
        // An <html> on top of the button is a page whose pointer events are locked (a modal menu), not a menu over it.
        if (r.covered) red.push(r.onTop === 'HTML' ? 'Stop TX takes no pointer events with the menu open (the page is locked)' : `the open menu covers every point of Stop TX (${r.onTop} is on top)`)
        if (r.halts !== 1) red.push(`one click on Stop TX stopped ${r.halts} times, not once`)
        if (!r.closed) red.push('the menu is still open after the click')
        if (!r.focusOnStop) red.push('the keyboard is not on Stop TX after the click')
        if (red.length) {
          console.error(`menustop-probe: RED at ${tag} — ${red.join('; ')}`)
          code = code || 1
          continue
        }
        const c = await run(size, screen, menu, 'lock')
        console.log(`menustop-probe: CONTROL lock ${tag}: ${JSON.stringify(c)}`)
        if (c.halts !== 0) {
          console.error(`menustop-probe: CONTROL FAILED at ${tag} — the planted modal lock did not swallow the click (halts ${c.halts}); check 2 cannot fail`)
          code = code || 1
        }
        const o = await run(size, screen, menu, 'cover')
        console.log(`menustop-probe: CONTROL cover ${tag}: ${JSON.stringify(o)}`)
        if (!o.covered) {
          console.error(`menustop-probe: CONTROL FAILED at ${tag} — a menu planted over the window did not cover Stop TX; check 1 cannot fail`)
          code = code || 1
        }
      }
    }
  }
  // Checks 4 and 5, and check 5's control (see the header).
  let covered = 0
  let under = 0
  let pointers = 0
  let exempted = 0
  let modals = 0
  // The Needed board's Countries menus opened (its filter bar opened first): none would mean that opener left the
  // triggers (renamed, or the bar no longer opened), and the boards safety sweep's listing of it rests on this.
  let countries = 0
  const exemptedBy = Object.fromEntries(OVER_MENUS.map(([name]) => [name, 0]))
  /** The screens a band menu was opened on. */
  const bandOn = new Set()
  const skipped = []
  // FT, and the four digital screens in their board frames: every overlay each offers, with every stop control clear.
  for (const [screen, win] of [...COVER_SCREENS.flatMap((sc) => sizesOf(sc).map((w) => [sc, w])), ...(WITH_FT ? SIMPLE_COVER_SCREENS : []).flatMap((sc) => SIMPLE_COVER_SIZES.map((w) => [sc, { ...w, simple: true }]))]) {
    const first = await cover(win, 0, null, screen, win.simple === true)
    if (first.error) {
      console.error(`menustop-probe: coverage at ${screen} ${win.name}: ${first.error}`)
      code = code || 1
      continue
    }
    for (let k = 0; k < first.names.length; k++) {
      const r = k === 0 ? first : await cover(win, k, null, screen, win.simple === true)
      // A trigger no scroll position brings wholly into the window and on top opens nothing an operator could open:
      // a counted skip.
      if (r.unreachable) {
        skipped.push(`${screen} ${win.name} "${r.name}"`)
        console.log(`menustop-probe: SKIP ${screen} ${win.name} "${r.name}": no scroll position brings it into the window, on top`)
        continue
      }
      if (r.error || r.absent) {
        console.error(`menustop-probe: coverage at ${screen} ${win.name} trigger ${k}: ${r.error ?? 'absent'}`)
        code = code || 1
        continue
      }
      console.log(`menustop-probe: COVER ${screen} ${win.name} "${r.name}" opened=${r.opened}: ${JSON.stringify(r.stops)}`)
      // A trigger that opened nothing measured nothing: that is a red, never a clear case.
      if (!r.opened) {
        console.error(`menustop-probe: RED at ${screen} ${win.name} — "${r.name}" opened nothing, so its overlay was never measured`)
        code = code || 1
        continue
      }
      covered += 1
      if (r.countries) countries += 1
      // A modal dialog: nothing held while it is open; closed with Esc, every stop control clear.
      if (r.modal) {
        modals += 1
        const bad = r.stops.filter((s) => !clear(s))
        console.log(`menustop-probe: MODAL ${screen} ${win.name} "${r.name}": open ${JSON.stringify(r.open)}; closed with Esc: ${r.closed}`)
        if (!r.closed || bad.length) {
          console.error(`menustop-probe: RED at ${screen} ${win.name} after the "${r.name}" dialog — ${!r.closed ? 'Esc did not close it' : bad.map((s) => `${s.stop} ${s.own} % its own, centre ${s.centre ? 'its own' : 'lost'}`).join('; ')}`)
          code = code || 1
        }
        continue
      }
      // Checks 7 and 8: the two exempt menus are held to dropping below their button instead of to 4, 6 and 6b; any other
      // menu that opens over the stops is a red.
      if (r.over) {
        const red = overReds(r.over)
        console.log(`menustop-probe: OVER STOPS ${screen} ${win.name} "${r.name}": ${JSON.stringify(r.over)}`)
        if (red.length) {
          console.error(`menustop-probe: RED at ${screen} ${win.name} with "${r.name}" open — ${red.join('; ')}`)
          code = code || 1
        } else {
          exempted += 1
          exemptedBy[r.over.exempt] += 1
          if (r.over.exempt === 'band') bandOn.add(screen)
        }
        continue
      }
      const bad = r.stops.filter((s) => !clear(s))
      if (bad.length) {
        console.error(`menustop-probe: RED at ${screen} ${win.name} with "${r.name}" open — ${bad.map((s) => `${s.stop} ${s.own} % its own, centre ${s.centre ? 'its own' : 'lost'}`).join('; ')}`)
        code = code || 1
      }
      if (r.under.length) {
        under += 1
        console.error(`menustop-probe: RED at ${screen} ${win.name} with "${r.name}" open — ${r.under.length} of its items under a stop control: ${r.under.slice(0, 4).map((u) => `"${u.item}" ${JSON.stringify(u.box)} under ${u.stop} ${JSON.stringify(u.stopBox)}`).join('; ')}`)
        code = code || 1
      }
      pointers += r.pointers.pointers
      if (r.pointers.pointers) console.log(`menustop-probe: POINTER ${screen} ${win.name} "${r.name}": ${JSON.stringify(r.pointers)}`)
      if (r.pointers.near.length || r.pointers.misread.length) {
        console.error(`menustop-probe: RED at ${screen} ${win.name} with "${r.name}" open — its pointer ${r.pointers.misread.length ? `could not be read (${JSON.stringify(r.pointers.misread)})` : `within ${GAP} px of a stop control: ${r.pointers.near.map((u) => `${JSON.stringify(u.box)} near ${u.stop} ${JSON.stringify(u.stopBox)}`).join('; ')}`}`)
        code = code || 1
      }
    }
    if (win.simple) continue
    const p = await cover(win, 0, 'part', screen)
    console.log(`menustop-probe: PLANT part ${screen} ${win.name}: ${JSON.stringify(p)}`)
    const tx = p.stops?.find((s) => s.stop === 'stop-tx')
    if (p.error || !tx || clear(tx)) {
      console.error(`menustop-probe: CONTROL FAILED at ${screen} ${win.name} — a menu planted over 40 % of Stop TX was not caught by check 4 (${p.error ?? JSON.stringify(tx)}); check 4 cannot fail`)
      code = code || 1
    }
    if (!p.error && !p.under?.length) {
      console.error(`menustop-probe: CONTROL FAILED at ${screen} ${win.name} — a menu planted over part of Stop TX has no item under it by check 6; check 6 cannot fail`)
      code = code || 1
    }
    const pp = await cover(win, 0, 'pointer', screen)
    console.log(`menustop-probe: CONTROL pointer ${screen} ${win.name}: ${JSON.stringify(pp)}`)
    if (pp.error || !pp.pointers.near.some((u) => u.stop === 'stop-tx') || pp.pointers.misread.length) {
      console.error(`menustop-probe: CONTROL FAILED at ${screen} ${win.name} — a pointer planted over Stop TX was not caught by check 6b (${pp.error ?? JSON.stringify(pp.pointers)}); check 6b cannot fail`)
      code = code || 1
    }
    const ov = await cover(win, 0, 'overstops', screen)
    console.log(`menustop-probe: CONTROL overstops ${screen} ${win.name}: ${JSON.stringify(ov)}`)
    const ovRed = ov.over ? overReds(ov.over) : []
    if (ov.error || !ov.over || ov.over.exempt || !ovRed.length || !ov.under?.length) {
      console.error(`menustop-probe: CONTROL FAILED at ${screen} ${win.name} — a menu that keeps clear, marked as opening over the stops, planted over Stop TX, was not red by checks 6 and 8 (${ov.error ?? JSON.stringify({ over: ov.over, reds: ovRed, under: ov.under?.length })}); the exemption could swallow another menu`)
      code = code || 1
    }
  }
  // Check 9: the menus that open from a row or a chip, with the row or the chip stood just above Stop TX.
  let anchors = 0
  let releases = 0
  const ANCHOR_CASES = [...Object.keys(ANCHORED).map((kind) => [kind, 'stop']), ['row', 'foot']]
  for (const win of WITH_FT ? ANCHOR_SIZES : []) {
    for (const [kind, place] of ANCHOR_CASES) {
      const r = await anchored(win, kind, place)
      const tag = `${win.name} ${kind} menu${place === 'foot' ? ' at the window foot' : ''}`
      console.log(`menustop-probe: ANCHORED ${tag}: ${JSON.stringify(r)}`)
      if (r.error) {
        console.error(`menustop-probe: RED at ${tag} — ${r.error}`)
        code = code || 1
        continue
      }
      anchors += 1
      // Check 9b: the release that opened it chose nothing and fell outside it, at every height let go at.
      const done = r.released.filter((u) => !u.skipped)
      releases += done.length
      const picks = done.filter((u) => !u.open || u.menus !== 1 || u.picked !== 0 || u.over)
      if (!r.control.item || r.control.picked < 1) {
        console.error(`menustop-probe: CONTROL FAILED at ${tag} — a right-click let go over an item of its menu was not counted as chosen (${JSON.stringify(r.control)}); check 9b cannot fail`)
        code = code || 1
      }
      if (done.length < 2 || picks.length) {
        console.error(`menustop-probe: RED at ${tag} — ${done.length < 2 ? `only ${done.length} of ${r.released.length} release points had the ${kind} on top` : picks.map((u) => `let go ${u.at === 0 ? 'at its top edge' : u.at === 1 ? 'at its foot' : 'across its middle'} ${JSON.stringify(u.point)}: ${[!u.open && 'the menu closed', u.menus !== 1 && `${u.menus} menus open`, u.picked && `${u.picked} item(s) chosen`, u.over && 'the menu stands over that point'].filter(Boolean).join(', ')}`).join('; ')}`)
        code = code || 1
      }
      if (place === 'foot') continue
      const bad = r.stops.filter((s) => !clear(s))
      if (bad.length || r.under.length) {
        console.error(`menustop-probe: RED at ${tag}, opened from a ${kind} just above Stop TX — ${[...bad.map((s) => `${s.stop} ${s.own} % its own, centre ${s.centre ? 'its own' : 'lost'}`), ...r.under.slice(0, 4).map((u) => `"${u.item}" ${JSON.stringify(u.box)} under ${u.stop} ${JSON.stringify(u.stopBox)}`)].join('; ')}`)
        code = code || 1
      }
    }
  }
  // Check 10 and its control (see the header): the right-click menu, opened on each stop control.
  let rclicks = 0
  let textBoxMenus = 0
  let textBoxesMoved = 0
  for (const [screen, win] of COVER_SCREENS.flatMap((sc) => sizesOf(sc).map((w) => [sc, w]))) {
    const r = await rightClick(win, screen)
    console.log(`menustop-probe: RIGHT-CLICK ${screen} ${win.name} on "${r.text}": ${JSON.stringify(r.cases?.map((c) => ({ stop: c.stop, at: c.at, skipped: c.skipped, disabled: c.disabled, opened: c.opened, own: c.own, menu: c.menu })))}`)
    if (r.error) {
      console.error(`menustop-probe: RED at ${screen} ${win.name} right-clicking the stop controls — ${r.error}`)
      code = code || 1
      continue
    }
    // A right-click on Stop TX must open the menu, or the check measured nothing. Another stop control may claim its
    // own right-click (or, disabled, take none), and then no menu is a menu that covers nothing.
    if (!r.cases.some((c) => c.stop === 'stop-tx' && c.opened)) {
      console.error(`menustop-probe: RED at ${screen} ${win.name} — a right-click on Stop TX with text highlighted opened no menu, so nothing was measured`)
      code = code || 1
    }
    for (const c of r.cases.filter((c) => c.opened)) {
      rclicks += 1
      const red = []
      if (!c.own) red.push(`the pixel right-clicked is no longer ${c.stop}'s, so a click there would not reach it`)
      const bad = c.stops.filter((s) => !clear(s))
      if (bad.length) red.push(bad.map((s) => `${s.stop} ${s.own} % its own, centre ${s.centre ? 'its own' : 'lost'}`).join('; '))
      if (c.under.length) red.push(`${c.under.length} of its items under a stop control: ${c.under.slice(0, 4).map((u) => `"${u.item}" ${JSON.stringify(u.box)} under ${u.stop} ${JSON.stringify(u.stopBox)}`).join('; ')}`)
      if (c.pointers.near.length || c.pointers.misread.length) red.push(`its pointer ${c.pointers.misread.length ? `could not be read (${JSON.stringify(c.pointers.misread)})` : `within ${GAP} px of a stop control: ${c.pointers.near.map((u) => `${JSON.stringify(u.box)} near ${u.stop} ${JSON.stringify(u.stopBox)}`).join('; ')}`}`)
      if (red.length) {
        console.error(`menustop-probe: RED at ${screen} ${win.name} with the right-click menu opened on ${c.stop} (menu ${JSON.stringify(c.menu)}) — ${red.join('; ')}`)
        code = code || 1
      }
    }
    // Check 11 (see the header): the text-box menu near a stop control.
    console.log(`menustop-probe: TEXT-BOX ${screen} ${win.name}: ${JSON.stringify(r.boxes?.map((b) => ({ name: b.name, d: b.d, at: b.at, items: b.items, menu: b.menu })))}`)
    if (!r.boxes?.length) console.log(`menustop-probe: note ${screen} ${win.name} — no enabled text box on screen, check 11 measured nothing here`)
    for (const b of r.boxes ?? []) {
      const red = []
      if (b.moved) {
        textBoxesMoved += 1
        console.log(`menustop-probe: note ${screen} ${win.name} — ${b.name} moved out of reach before its right-click, not measured (box ${JSON.stringify(b.over?.box)}, ${b.over?.over} on top of it; aimed at ${JSON.stringify(b.tries)})`)
        continue
      }
      textBoxMenus += 1
      if (b.items !== 4) red.push(`the text-box menu did not open with its four rows (${b.items}), so nothing was measured`)
      const bad = b.stops.filter((s) => !clear(s))
      if (bad.length) red.push(bad.map((s) => `${s.stop} ${s.own} % its own, centre ${s.centre ? 'its own' : 'lost'}`).join('; '))
      if (b.under.length) red.push(`${b.under.length} of its items under a stop control: ${b.under.slice(0, 4).map((u) => `"${u.item}" ${JSON.stringify(u.box)} under ${u.stop}`).join('; ')}`)
      if (b.pointers.near.length || b.pointers.misread.length) red.push(`its pointer near a stop control: ${JSON.stringify(b.pointers)}`)
      if (red.length) {
        console.error(`menustop-probe: RED at ${screen} ${win.name} with the text-box menu opened in "${b.name}" ${b.d} px from a stop control (menu ${JSON.stringify(b.menu)}) — ${red.join('; ')}`)
        code = code || 1
      }
    }
    // A screen with text boxes near the stops, none of which was right-clicked, measured nothing: not a pass.
    if (r.boxes?.length && r.boxes.every((b) => b.moved)) {
      console.error(`menustop-probe: RED at ${screen} ${win.name} — every one of its ${r.boxes.length} text boxes nearest a stop control moved out of reach, so check 11 measured nothing here`)
      code = code || 1
    }
    if (!r.control || clear(r.control)) {
      console.error(`menustop-probe: CONTROL FAILED at ${screen} ${win.name} — the right-click menu planted over 40 % of Stop TX was not caught (${JSON.stringify(r.control)}); check 10 cannot fail`)
      code = code || 1
    }
  }
  // Check 11 measured nothing anywhere: no text box was right-clicked on any screen, so it proved nothing. (A partial
  // run may cover only screens with no text box, SSTV's; the per-screen red above still holds there.)
  if (!PART && textBoxMenus === 0) {
    console.error(`menustop-probe: RED — no text box near a stop control was right-clicked on any screen (${textBoxesMoved} moved out of reach), so check 11 measured nothing`)
    code = code || 1
  }
  // Check 7: each exemption is exercised, or it is dead (a renamed trigger) and proves nothing.
  if (COVER_SCREENS.includes('operate') && exemptedBy['More modes'] === 0) {
    console.error(`menustop-probe: RED — FT's mode menu was never opened, so its exemption was never checked`)
    code = code || 1
  }
  for (const s of COVER_SCREENS.filter((x) => x !== 'needed' && !bandOn.has(x))) {
    console.error(`menustop-probe: RED — the band menu was never opened on ${s}, so its exemption was never checked there`)
    code = code || 1
  }
  if (COVER_SCREENS.includes('needed') && countries === 0) {
    console.error(`menustop-probe: RED — the Needed board's Countries menu was never opened, so it was never measured over the stops`)
    code = code || 1
  }
  // Every case must run: a band pill the probe cannot find (a renamed trigger) would otherwise shrink it to Help.
  const all = WITH_FT ? SIZES.length * SCREENS.length * MENUS.length : 0
  if (PART) {
    console.log(`menustop-probe: PARTIAL (MENUSTOP_COVER=${PART.join(',')}) — ${covered} overlays opened, ${under} with an item under a stop control, ${pointers} menu pointers measured, ${rclicks} right-click menus on a stop control, ${textBoxMenus} text-box menus near one (${textBoxesMoved} boxes moved out of reach, not measured); exit ${code || 3}`)
    code = code || 3
  } else if (ran !== all) {
    console.error(`menustop-probe: ${ran} of ${all} cases ran`)
    code = code || 1
  }
  if (code === 0 && HALF) console.log(`menustop-probe: this run is the half MENUSTOP_SCREENS=${HALF.join(',')}${WITH_FT ? ', with the checks that are not per screen' : '; the checks that are not per screen (1 to 3, the Simple rows, 9) run in the half with operate'}`)
  // The PASS names only what this run checked: the half without operate ran the per-screen checks alone, and FT's and
  // the Needed board's own checks belong to the half whose screens they are.
  const floorToo = ['operate', 'needed'].filter((s) => COVER_SCREENS.includes(s)).map((s) => (s === 'operate' ? 'FT' : 'Needed'))
  const atFloor = floorToo.length ? ` (${floorToo.join(' and ')} at ${FLOOR.name} too)` : ''
  const countriesSaid = COVER_SCREENS.includes('needed') ? `the Needed board's Countries menu ${countries} times among them; ` : ''
  const perScreen = `${covered} overlays opened on ${COVER_SCREENS.join(', ')} at ${COVER_SIZES.map((w) => w.name).join(', ')}${atFloor} left every stop control clear and no item under one, but for the menus that open over the stops, which dropped below their buttons in ${exempted} cases (${OVER_MENUS.map(([n]) => `${n} ${exemptedBy[n]}`).join(', ')}) (${countriesSaid}${modals} modal dialogs among them covered the stops while open and, closed with Esc, left them clear; ${pointers} menu pointers drawn, none within ${GAP} px of a stop control`
  if (code === 0 && HALF && !WITH_FT) console.log(`menustop-probe: PASS (MENUSTOP_SCREENS=${HALF.join(',')}) — ${perScreen}), a menu that keeps clear marked as opening over the stops caught at each, a menu planted over part of Stop TX caught at each, and a pointer planted over Stop TX caught at each; with text highlighted, the right-click menu opened on a stop control ${rclicks} times, each time clear of every stop control and the pixel right-clicked still the control's, and that menu planted over Stop TX caught at each; the four-row text-box menu opened in the text boxes nearest a stop control ${textBoxMenus} times, each clear (${textBoxesMoved} boxes moved out of reach and were not measured)`)
  else if (code === 0) console.log(`menustop-probe: PASS — ${perScreen}; a menu that keeps clear marked as opening over the stops was caught at each), ${anchors} menus opened from a row, a chip or ATU, ${releases} right-click releases on them choosing nothing, the Simple layout's rows (${SIMPLE_COVER_SCREENS.join(', ')} at 1280×720 and 1366×768, its sheets among the overlays) included (${skipped.length} skipped, no scroll position reaches them: ${skipped.join(', ') || 'none'}), a menu planted over part of Stop TX caught at each, and a pointer planted over Stop TX caught at each; with text highlighted, the right-click menu opened on a stop control ${rclicks} times, each time clear of every stop control and the pixel right-clicked still the control's, and that menu planted over Stop TX caught at each; the four-row text-box menu opened in the text boxes nearest a stop control ${textBoxMenus} times, each clear (${textBoxesMoved} boxes moved out of reach and were not measured); ${ran} cases: with Help or the band menu open, one real click on Stop TX stopped once, closed the menu and left the keyboard on Stop TX, at ${SIZES.map(([s, v]) => `${s.name} (${v})`).join(' and ')} on ${SCREENS.join(' and ')}; each planted modal lock and covering menu caught`)
  process.exitCode = code
} finally {
  await browser.stop()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
