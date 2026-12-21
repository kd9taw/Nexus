// Edit mode on the operating screens, in real Chrome: `scripts/browser-probe --desktop boardedit`.
//
// A board is edited in place (components/boardEditSession): the edit bar stands over the section tabs' own box in the
// shell's second row, and each widget of the board gets a cap over its own box. jsdom lays nothing out, so this probe
// opens the REAL app (index.html, App) with src/api.ts swapped for the waterfalls probe's stub, on every operating
// screen, at the laptop floor, full HD and the ultra-wide, and asserts:
//   (a) ENTERING EDIT MODE MOVES NOTHING OF THE FRAME'S TRANSMIT CHROME: Stop TX, the transmit strip, the dock and the
//       shell's second row are the same boxes (to 0.5 px) before, in, and after edit mode;
//   (b) STOP TX IS WHOLE IN THE WINDOW AND THE TOPMOST THING AT ITS CENTRE in edit mode, off the air and on it;
//   (c) EVERY CAP IS INSIDE ITS REGION (the head or the canvas) and meets neither the strip nor the dock; the strip and
//       the dock hold no cap and nothing in them is inert;
//   (d) DONE IS WHOLE IN THE WINDOW AND TOPMOST: edit mode can always be left;
//   (e) ESC DOES WHAT IT DID with the keyboard on a cap: the same stops are asked for, each as many times, as with
//       the keyboard on the page before edit mode (FT, Tempo, Phone and CW: at least the one halt), and edit mode is
//       still on after it;
//   (g) SPACE ON PHONE KEYS AND UNKEYS AS BEFORE: held and released with the keyboard on a cap it asks the radio for
//       exactly what it asks for with the keyboard on the page before edit mode (the key down, the key up);
//   (h) NO EDIT IN THE CANVAS MOVES THE STRIP OR THE DOCK: with the keyboard on a canvas panel, a width step, a height
//       step, a removal and its undo each leave Stop TX, the strip, the dock and the row where they were (the first
//       of them makes the operator's own board from the factory board, which must move nothing either), and the
//       steps did change the board;
//   (i) THE HEAD'S DIVIDER, DRAGGED, COVERS NOTHING OF THE STRIP AND MOVES NOTHING: pressed with the real mouse and
//       moved 30 px down, over the transmit strip, the divider follows as a preview, the strip and Stop TX stand where
//       they were, Stop TX is still topmost, and at the divider's own place the topmost thing is the strip's, not the
//       divider; Esc then cancels the drag (and halts), and the release changes no board;
//   (j) THE PALETTE IS INSIDE THE CANVAS: opened from ＋ Add panel (whole in the window and topmost, like Done), the
//       drawer is inside the canvas's box and meets neither the strip nor the dock; Stop TX, the strip, the dock and
//       the row do not move and Stop TX is topmost; a row clicked adds its panel and still nothing of them moves; Esc
//       in the drawer closes it, halts once, and does not leave edit mode; on the air it is shut; and (#717) the drawer
//       stands BESIDE the board on every screen: with it open, and after a panel is added from it, it lies over no
//       panel's ✕, the canvas does not scroll sideways, no cell's content is wider than its cell and no two cells
//       overlap; its own ✕ shuts it;
//   (k) A PANEL'S ⚙ MENU DOES NOT COVER STOP TX: opened on the panel just added (the clock, which has options), Stop TX
//       is still whole and topmost and nothing of the strip, the dock or the row moved; Esc closes it;
//   (l) EVERY HANDLE OF A SELECTED PANEL (its edges and its corners), DRAGGED TO BOTH ITS LIMITS with the real mouse
//       (far past them, each way): each handle is its own panel's, inside the head or the canvas, at least 24 px each
//       way to hit, and nothing of it is painted over the strip or the dock; while it is held the strip, the dock and
//       Stop TX stand still and the handle says what the release would leave; after each release they stand where they
//       were, Stop TX is topmost, the canvas does not scroll sideways, no cell's content is wider than its cell, and no
//       two cells overlap; and the drags did change the board (somewhere on every run);
//   (s) THE GAP A REMOVED PANEL LEAVES IS CLOSED (#587), on Phone and CW: with VFO B taken off its board, added back
//       and its edges dragged to both limits, no slot of the head or the canvas is left uncovered that was covered
//       before, at any step; and with VFO B back (it lands in the canvas, over Recent contacts, which it squeezes
//       toward its floor), every panel is drawn inside its own box: none runs past the foot of its widget frame;
//   (r) OUTSIDE EDIT MODE, ON THE BOARD OF THE OPERATOR'S OWN THE EDITS ABOVE MADE: only the canvas says it takes
//       gestures (the head does not); the panel under the pointer gets thin handles, all inside the canvas, none over
//       the strip or the dock; a panel carried by its title bar across Stop TX and the dock draws nothing over them and
//       drops nothing there, and dropped on another panel changes the board with one line whose Undo puts it back; a
//       handle dragged far both ways moves nothing of the strip, the dock or the row, keeps its drag while the pointer
//       crosses the next panel, and its release after a step changes the board; ON THE AIR, and WITH TX ARMED AND
//       NOT KEYED, no handle is drawn and a title bar pressed and carried moves nothing (armed, it says why); with
//       the layout locked the canvas takes nothing;
//   (q) IN EVERY ONE OF THE NINE LANGUAGES, on FT at the floor and at the smallest window: every button of the edit
//       bar is whole and reachable, the row is no taller and Stop TX stands where it stood; the palette's title, close
//       button, search box and every row fit inside the drawer;
//   (m) A PANEL CARRIED WITH THE REAL MOUSE ACROSS THE TRANSMIT STRIP AND THE DOCK DRAWS NOTHING OVER THEM: pressed on
//       its cap's line and moved over Stop TX and over the dock, no ghost exists outside the head and the canvas, the
//       topmost thing at Stop TX's centre is Stop TX and at the dock's centre the dock's own, and nothing of them
//       moves; a release over the dock drops nothing; carried on to another panel the ghost is inside the canvas, and
//       the release there changes the board and still moves nothing of the strip, the dock or the row;
//   (n) WHERE THE STRIP OR THE DOCK IS PARKED OVER THE CANVAS (a short window: the frame scrolls), A POINT ON IT IS NO
//       PLACE: a panel carried to a point whose topmost element is the strip's or the dock's while a panel or the canvas
//       lies under it there draws no ghost, and let go there changes no board;
//   (o) ENTER STAYS THE DOCK'S: with a panel selected in edit mode, Enter on the dock's first button and Enter in its
//       first text box (a letter typed first) ask the radio for exactly what they ask for outside edit mode;
//   (f) ON THE AIR no cap offers a ✕ and the head's divider is not a divider; with the keyboard on a canvas panel's
//       cap (asserted: the cap is focused by its key), Delete changes no board, and Esc halts and does not leave.
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · the caps put in the flow of their widgets must move Stop TX (a);
//   · a cap let out of its widget's box, over the window, must cover Stop TX (b);
//   · the spill check (s) on every row it runs on, two-sided: each box with room is held between its pane's floor and its
//     content height; panes as shipped must not spill from that, panes held at their content height must. And VFO B must
//     squeeze a panel itself on every window but the two big ones (3440×1440, 4K at 175 %), where nothing is squeezed.
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { BELOW_FLOOR, FHD, FLOOR, UWQHD, at as screenAt, metrics } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__boardedit-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Every mode's screen on: a fresh profile hides some. */
const FEATURES = JSON.stringify({ profile: 'custom', enabled: { rtty: true, psk: true, sstv: true, js8: true, jtty: true, aprs: true, chat: true } })
// BELOW_FLOOR (780×438, the smallest window there is): the frame scrolls there, and the strip and the dock park OVER
// the canvas, which is where "the strip and the dock are no target" has to be held.
// The 4K screen at 175 % is the tester's own (a low-vision set-up, 2194×1234 to lay out in): the fifth size, a run of
// its own (`--desktop boardedit4k`).
const UHD_175 = screenAt(3840, 2160, 175)
const SIZES = [FLOOR, FHD, UWQHD, BELOW_FLOOR, UHD_175]
/** The windows where every box holds its content: VFO B squeezes nothing there, by design (the spill check (s)). */
const SQUEEZE_FREE = [UWQHD, UHD_175]
/** [name, the main window's route, the frame's id]. */
const ALL_VIEWS = [['FT', 'operate', 'ft'], ['Tempo', 'chat', 'tempo'], ['Phone', 'phone', 'phone'], ['CW', 'cw', 'cw'], ['RTTY', 'rtty', 'rtty'], ['PSK', 'psk', 'psk'], ['JTTY', 'jtty', 'jtty'], ['SSTV', 'sstv', 'sstv'], ['JS8', 'js8', 'js8'], ['APRS', 'aprs', 'aprs']]
/** BOARDEDIT_VIEWS=FT,CW and BOARDEDIT_SIZES=0,2 (indices into SIZES) narrow a run; the controls always run.
 *  THE PROBE IS REGISTERED AS THREE (scripts/browser-probe), each inside one CI shard's time for a probe: `boardedit`
 *  is every screen at the first two sizes, `boardeditwide` every screen at the last two, `boardeditlangs` the nine
 *  languages (BOARDEDIT_LANGS=all, no screens). Run with no variable set it is all the screens at all four sizes. */
const VIEWS = process.env.BOARDEDIT_VIEWS ? ALL_VIEWS.filter(([n]) => process.env.BOARDEDIT_VIEWS.split(',').includes(n)) : ALL_VIEWS
const RUN_SIZES = process.env.BOARDEDIT_SIZES ? process.env.BOARDEDIT_SIZES.split(',').map((i) => SIZES[Number(i)]) : SIZES

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')).replace(
  'export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return 1 }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`,
)
// The APRS map probe's answers, for the APRS screen (lists its screen reads; the generic `{}` is no list).
stubSrc += '\n' + (await readFile(join(UI, 'probe', 'aprsmap-api.ts'), 'utf8'))
if (!stubSrc.includes('__push')) throw new Error('boardedit: the stub seam did not apply; probe/waterfalls-api.ts changed shape')
// Every stop the app asks for, counted by name (the Esc check); lists a screen reads on mount.
stubSrc += "\nconst __stops: Record<string, number> = {}\nconst __calls: Record<string, number> = {}\n;(globalThis as any).__stops = () => ({ ...__stops })\n;(globalThis as any).__calls = () => ({ ...__calls })\nexport async function haltTx(): Promise<any> { __stops.haltTx = (__stops.haltTx ?? 0) + 1; return snapshot }\nexport async function getVoiceMessages(): Promise<any> { return [] }\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
// A mode's own stop or abort is counted and never answers: its screen would read a state out of the generic `{}`.
const stopLike = (n) => /stop|abort|halt|cancel/i.test(n)
// A digital mode's own send is counted and never answers either: its screen reads its engine's state out of the
// answer, and the generic `{}` is none.
const modeSend = (n) => /^(rtty|psk|jtty|js8|sstv|aprs)/i.test(n) && /send|transmit/i.test(n)
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` + names.filter((n) => !own.has(n)).map((n) => (stopLike(n)
  ? `export function ${n}(..._a: unknown[]): Promise<any> { __stops[${JSON.stringify(n)}] = (__stops[${JSON.stringify(n)}] ?? 0) + 1; return new Promise(() => {}) }`
  // Everything else is counted too (what a key asks the radio for), and answers with the snapshot where the app reads
  // one back (a key or a transmit switch), else with the generic `{}`.
  : modeSend(n)
  ? `export function ${n}(..._a: unknown[]): Promise<any> { __calls[${JSON.stringify(n)}] = (__calls[${JSON.stringify(n)}] ?? 0) + 1; return new Promise(() => {}) }`
  : `export async function ${n}(..._a: unknown[]): Promise<any> { __calls[${JSON.stringify(n)}] = (__calls[${JSON.stringify(n)}] ?? 0) + 1; return ${/ptt|^set|^key|tune/i.test(n) ? 'snapshot' : '{}'} }`)).join('\n')
const swap = {
  name: 'boardedit-probe-api',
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
await writeFile(STUB_API, '// generated by probe/boardedit-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-boardedit-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap], server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

/** In the page: helpers on `window.__be` for the frame `frame`. */
const HELPERS = (frame) => `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame="${frame}"]')
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const seen = (el) => {
    if (!el) return { whole: false, top: false }
    const r = el.getBoundingClientRect()
    const whole = r.width > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5
    if (!whole) return { whole, top: false }
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const top = !!t && (t === el || el.contains(t))
    return { whole, top }
  }
  const strip = () => fr()?.querySelector(':scope > .cockpit-txstrip, :scope > .cockpit-ftstrip') ?? [...(fr()?.children ?? [])].find((k) => k.querySelector('.op-btn.stop'))
  const dock = () => fr()?.querySelector(':scope > .cockpit-txdock') ?? fr()?.lastElementChild
  const stop = () => strip()?.querySelector('.op-btn.stop') ?? fr()?.querySelector('.op-btn.stop')
  const meets = (a, b) => a && b && a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5
  const inside = (a, b) => a && b && a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5
  window.__be = {
    ready: () => !!(fr() && stop() && document.querySelector('.board-menu-btn')),
    // The transmit chrome's boxes, and the row's.
    // Read with the frame scrolled to its top: where the frame scrolls (a short window) a box's place in the window
    // follows the scroll, and what is held here is the LAYOUT (that Stop TX is whole and topmost wherever the frame is
    // scrolled to is read by the stop check as the frame stands, and by the stop probes).
    boxes: () => (fr().scrollTop = 0, { stop: box(stop()), strip: box(strip()), dock: box(dock()), row: box(document.querySelector('.shell-row')), frame: box(fr()) }),
    // Whether a box of the board is PAINTED over the strip or the dock: where the two meet, what is topmost at the
    // middle of their overlap is the board's (inside the head or the canvas) and not the strip's or the dock's. A strip
    // or a dock parked over the canvas meets its panels by geometry and is on top of them: that is not this.
    paintsOver: (b) => [strip(), dock()].some((el) => { const c = box(el); if (!meets(b, c)) return false
      const x0 = Math.max(b.x, c.x), x1 = Math.min(b.x + b.w, c.x + c.w), y0 = Math.max(b.y, c.y), y1 = Math.min(b.y + b.h, c.y + c.h)
      // Five points of the overlap (its middle and towards each corner): one point can fall on a gap of the surface.
      return [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].some(([fx, fy]) => { const t = document.elementFromPoint(x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy)
        return !!t && !el.contains(t) && !!t.closest('.board-head, .board-canvas') }) }),
    stop: () => seen(stop()),
    menu: () => box(document.querySelector('.board-menu-btn')),
    item: () => box([...document.querySelectorAll('[role="menuitem"]')].find((i) => /Edit this board/.test(i.textContent ?? ''))),
    // The item and the part of its menu in sight: a capped menu (menuClear.ts) scrolls inside itself, and a row
    // below its cap is not one the operator can see, nor click.
    itemView: () => { const i = [...document.querySelectorAll('[role="menuitem"]')].find((x) => /Edit this board/.test(x.textContent ?? '')); const m = i?.closest('[role="menu"]'); return i && m ? { item: box(i), menu: box(m), inside: inside(box(i), box(m)) } : null },
    itemOff: () => [...document.querySelectorAll('[role="menuitem"]')].find((i) => /Edit this board/.test(i.textContent ?? ''))?.getAttribute('aria-disabled') === 'true',
    editing: () => !!document.querySelector('.shell-edit') && !!fr()?.hasAttribute('data-board-editing'),
    done: () => { const b = [...document.querySelectorAll('.shell-edit button')].find((x) => x.classList.contains('shell-edit-done')); return { box: box(b), ...seen(b), chip: box(document.querySelector('.shell-tools .theme-chip'))?.h ?? null } },
    caps: () => {
      const caps = [...fr().querySelectorAll('.board-edit-cap')].filter((c) => !c.closest('[hidden]'))
      const s = box(strip()), d = box(dock())
      return {
        n: caps.length,
        // A cap outside its region's box, or meeting the strip or the dock (what can be seen of it: its region clips it).
        out: caps.filter((c) => { const reg = c.closest('.board-head, .board-canvas'); if (!reg) return true; const r = box(reg), b = box(c)
          const vis = { x: Math.max(b.x, r.x), y: Math.max(b.y, r.y), w: Math.min(b.x + b.w, r.x + r.w) - Math.max(b.x, r.x), h: Math.min(b.y + b.h, r.y + r.h) - Math.max(b.y, r.y) }
          if (vis.w <= 0 || vis.h <= 0) return false
          return !inside(b, box(c.parentElement)) || window.__be.paintsOver(vis) }).map((c) => c.dataset.editItem + (window.__BE_DEBUG ? ' ' + JSON.stringify({ cap: box(c), widget: box(c.parentElement), region: box(c.closest('.board-head, .board-canvas')), strip: s, dock: d, cs: getComputedStyle(c.parentElement).position + '/' + getComputedStyle(c.parentElement).display }) : '')),
        inChrome: [strip(), dock()].filter((el) => el?.querySelector('.board-edit-cap, [inert]') || el?.closest('[inert]')).length,
        withX: caps.filter((c) => c.querySelector('button.be-x:not(.be-gear)')).length,
        radioX: !!fr().querySelector('.board-edit-cap[data-edit-item="radioLine"] button.be-x:not(.be-gear), .board-edit-cap[data-edit-item="radioHeadLine"] button.be-x:not(.be-gear)'),
      }
    },
    // The keyboard on a canvas panel that can be removed (so not the radio line), by its key or the first one.
    focusCanvasCap: (key) => { const caps = [...fr().querySelectorAll('.board-canvas .board-edit-cap')].filter((x) => x.querySelector('button.be-x:not(.be-gear)') && !x.closest('[hidden]')); const c = caps.find((x) => x.dataset.editItem === key) ?? caps[0]; c?.focus({ preventScroll: true }); return document.activeElement === c ? c.dataset.editItem : null },
    arrangement: () => fr().querySelector('.board-canvas').getAttribute('style') + '|' + [...fr().querySelectorAll('.board-canvas .board-widget')].map((w) => w.dataset.item + ':' + w.getAttribute('style')).join(','),
    // The keyboard on a cap, BY ITS KEY (data-edit-item), whether or not it offers a ✕ (on the air none does); with no
    // key, the first that can be removed. Answers the key only where that cap HAS the focus: every caller checks it.
    focusCap: (key) => { const caps = [...fr().querySelectorAll('.board-edit-cap')].filter((x) => !x.closest('[hidden]')); const c = key ? caps.find((x) => x.dataset.editItem === key) : caps.find((x) => x.querySelector('button.be-x:not(.be-gear)')); c?.focus({ preventScroll: true }); return c && document.activeElement === c ? c.dataset.editItem : null },
    focused: () => document.activeElement?.classList?.contains('board-edit-cap') ? document.activeElement.dataset.editItem : null,
    add: () => { const b = document.querySelector('.shell-edit .shell-edit-add'); return { box: box(b), ...seen(b) } },
    palette: () => { const d = fr().querySelector('.board-palette'); if (!d) return null; const b = box(d), c = box(fr().querySelector(':scope > .board-canvas')); return { box: b, inCanvas: inside(b, c), meets: window.__be.paintsOver(b), parent: d.parentElement.className.split(' ')[0], rows: d.querySelectorAll('[role="option"]').length } },
    // Every panel's ✕ (#717) whose middle is in the window and inside what can be seen of its region (the head or the
    // canvas), and those of them the PALETTE is on top of. Only the palette: a short window parks the strip or the
    // dock over the canvas, and a selected panel's handle meets its own ✕ there, each with the palette shut as open
    // (the parked surfaces and the handles have checks of their own above).
    xsCovered: () => { const xs = [...fr().querySelectorAll('.board-edit-cap button.be-x:not(.be-gear)')].filter((x) => !x.closest('[hidden]')); let n = 0; const covered = []
      for (const x of xs) { const q = x.getBoundingClientRect(), reg = x.closest('.board-head, .board-canvas')?.getBoundingClientRect(); if (!reg || q.width <= 0) continue
        const cx = q.left + q.width / 2, cy = q.top + q.height / 2
        if (cx < Math.max(0, reg.left) || cx > Math.min(innerWidth, reg.right) || cy < Math.max(0, reg.top) || cy > Math.min(innerHeight, reg.bottom)) continue
        n++; const t = document.elementFromPoint(cx, cy); if (!t?.closest('.board-palette')) continue
        covered.push(x.closest('.board-edit-cap').dataset.editItem) }
      return { n, covered } },
    // The palette's own ✕ (its close button): its box.
    paletteX: () => box(fr().querySelector('.board-palette .be-palette-head button.be-x')),
    // A row of a panel that is not on the board yet, scrolled into view: its box and its widget.
    // (A shared box first, the clock: it has options, so its ⚙ can be opened below.)
    paletteRow: () => { const rows = [...fr().querySelectorAll('.board-palette [role="option"]:not([data-on])')]; const r = rows.find((x) => x.dataset.widget === 'clock') ?? rows[0]; if (!r) return null; r.scrollIntoView({ block: 'nearest' }); return { box: box(r), widget: r.dataset.widget } },
    gear: (key) => (() => { const g = [...fr().querySelectorAll('.board-edit-cap')].find((c) => c.dataset.editItem === key && !c.closest('[hidden]'))?.querySelector('.be-gear'); g?.scrollIntoView({ block: 'nearest' }); return box(g) })(),
    menuOpen: () => [...document.querySelectorAll('.ui-menu [role="menuitem"]')].map((i) => i.textContent).length,
    capFocused: (key) => document.activeElement?.classList?.contains('board-edit-cap') && document.activeElement.dataset.editItem === key,
    addFocused: () => document.activeElement?.classList?.contains('shell-edit-add') === true,
    focusSearch: () => { const i = fr().querySelector('.board-palette input[type="search"]'); i?.focus({ preventScroll: true }); return document.activeElement === i },
    // Two canvas panels a drag can go between: where to press the first (its cap's line, clear of its buttons) and the
    // centre of the second.
    dragPair: () => { const caps = [...fr().querySelectorAll('.board-canvas .board-edit-cap')].filter((c) => !c.closest('[hidden]') && c.getBoundingClientRect().height > 40 && c.getBoundingClientRect().width > 120); if (caps.length < 2) return null
      // Both points must be the panel's own on screen (not under a parked strip or dock): the handle of the first, a
      // point of the second's middle band. That band is the middle of what can be SEEN of the panel, well clear of the
      // canvas's own edge (as livePair's): the canvas clips a panel taller than its room, and a point a fraction of a
      // pixel inside the clip is the panel's for the hit test here and off the canvas for the carry's next move.
      const on = (cap, x, y) => { const t = document.elementFromPoint(x, y); return !!t && cap.contains(t) && x > 0 && y > 0 && x < innerWidth && y < innerHeight }
      const handle = (cap) => { const t = cap.querySelector('.board-edit-tag').getBoundingClientRect(); const pt = [t.left + 40, t.top + t.height / 2]; return on(cap, pt[0], pt[1]) ? pt : null }
      const middle = (cap) => { const q = cap.getBoundingClientRect(), c = cap.closest('.board-canvas').getBoundingClientRect(); const top = Math.max(q.top, c.top + 20), bottom = Math.min(q.bottom, c.bottom - 20, innerHeight - 4); if (bottom - top < 12) return null
        for (const f of [0.5, 0.42, 0.58, 0.35, 0.65]) { const pt = [q.left + q.width / 2, top + (bottom - top) * f]; if (on(cap, pt[0], pt[1])) return pt } return null }
      for (const a of caps) { const from = handle(a); if (!from) continue
        for (const b of [...caps].reverse()) { if (b === a) continue; const to = middle(b); if (to) return { from, to, a: a.dataset.editItem, b: b.dataset.editItem } } }
      return null },
    ghosts: () => { const all = [...document.querySelectorAll('.board-edit-ghost')]; return { n: all.length, outside: all.filter((g) => !g.parentElement.matches('.board-head, .board-canvas')).length, box: box(all[0]),
      // What can be seen of a ghost (its region clips it) meets neither the strip nor the dock.
      meets: all.some((g) => { const b = box(g), r = box(g.parentElement); const vis = { x: Math.max(b.x, r.x), y: Math.max(b.y, r.y), w: Math.min(b.x + b.w, r.x + r.w) - Math.max(b.x, r.x), h: Math.min(b.y + b.h, r.y + r.h) - Math.max(b.y, r.y) }; if (vis.w <= 0 || vis.h <= 0) return false
        // A ghost takes no pointer, so a hit test passes through it and cannot see it: it is made to take the pointer
        // for the length of the sample, and is then what the hit test answers wherever it is painted on top.
        g.style.pointerEvents = 'auto'
        try { return [strip(), dock()].some((el) => { const c = box(el); if (!meets(vis, c)) return false
          const x0 = Math.max(vis.x, c.x), x1 = Math.min(vis.x + vis.w, c.x + c.w), y0 = Math.max(vis.y, c.y), y1 = Math.min(vis.y + vis.h, c.y + c.h)
          return [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].some(([fx, fy]) => { const t = document.elementFromPoint(x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy); return t === g || g.contains(t) }) }) } finally { g.style.removeProperty('pointer-events') } }) } },
    centres: () => { const s = stop().getBoundingClientRect(), d = dock().getBoundingClientRect(); const ts = document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2), td = document.elementFromPoint(d.left + d.width / 2, d.top + Math.min(d.height / 2, 20))
      return { stop: [s.left + s.width / 2, s.top + s.height / 2], dock: [d.left + d.width / 2, d.top + Math.min(d.height / 2, 20)], stopTop: !!ts && (ts === stop() || stop().contains(ts)), dockTop: !!td && dock().contains(td) } },
    // A point on a parked surface (the strip's or the dock's own element is topmost there) with the canvas or a panel
    // under it: scanned over the window. Null where nothing is parked over the canvas.
    parkedPoint: () => { const chrome = (el) => !!el && (strip().contains(el) || dock().contains(el)); const c = fr().querySelector(':scope > .board-canvas')
      for (let y = innerHeight - 6; y > 0; y -= 8) for (let x = 40; x < innerWidth - 40; x += 60) { const all = document.elementsFromPoint(x, y); if (chrome(all[0]) && all.some((el) => el === c || el.classList?.contains('board-edit-cap'))) return [x, y] }
      return null },
    scrollTop: () => { fr().scrollTop = 0; return fr().scrollHeight - fr().clientHeight },
    // The dock's first enabled button and its first text box, for the Enter check.
    // (A key that sends first, where the dock has one: Tx 1, Send, CQ, a macro key. Else its first button.)
    dockButton: () => { const all = [...dock().querySelectorAll('button')].filter((x) => !x.disabled && x.getBoundingClientRect().width > 0); const name = (x) => (x.getAttribute('aria-label') || x.textContent || '').trim(); const b = all.find((x) => /^tx ?1\b|^send\b|\bcq\b|^f1\b/i.test(name(x))) ?? all[0]; b?.focus({ preventScroll: true }); return !!b && document.activeElement === b ? (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 24) : null },
    // (The box that sends first, where the dock has one: its placeholder says to type and send. Else its first box.)
    dockInput: () => { const all = [...dock().querySelectorAll('input[type="text"], input:not([type]), textarea')].filter((x) => !x.disabled && !x.readOnly && x.getBoundingClientRect().width > 0); const i = all.find((x) => /send|type|message|free text/i.test(x.getAttribute('placeholder') || x.getAttribute('aria-label') || '')) ?? all[0]; i?.focus({ preventScroll: true }); return !!i && document.activeElement === i ? (i.getAttribute('placeholder') || i.getAttribute('aria-label') || 'text').slice(0, 24) : null },
    clearInput: () => { const i = document.activeElement; if (i && 'value' in i) { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })) } return 1 },
    // The frame scrolled to a part of its range (0 its top, 1 its end); answers the range.
    scrollTo: (f) => { const r = fr().scrollHeight - fr().clientHeight; fr().scrollTop = Math.round(r * f); return r },
    selected: () => fr().querySelector('.board-edit-cap[data-selected]')?.dataset.editItem ?? null,
    // The handles drawn now (the selected panel's in edit mode; outside it, the panel's under the pointer): whose, which,
    // where, and whether what can be seen of each is painted over the strip or the dock.
    handles: () => [...fr().querySelectorAll('.board-edit-handle')].map((h) => { const b = box(h), reg = h.parentElement, r = box(reg)
      const vis = { x: Math.max(b.x, r.x), y: Math.max(b.y, r.y), w: Math.min(b.x + b.w, r.x + r.w) - Math.max(b.x, r.x), h: Math.min(b.y + b.h, r.y + r.h) - Math.max(b.y, r.y) }
      return { id: h.dataset.handle, of: h.dataset.handleOf, axis: h.dataset.axis, fixed: h.hasAttribute('data-fixed'), live: h.hasAttribute('data-live'), region: reg.matches('.board-head') ? 'head' : reg.matches('.board-canvas') ? 'canvas' : 'OUTSIDE', box: b, over: vis.w > 0 && vis.h > 0 && window.__be.paintsOver(vis), limit: h.hasAttribute('data-limit'), words: h.textContent } }),
    // A point of a handle that is the handle's own on screen (topmost there, inside the window), or null.
    handlePoint: (of, id) => { const h = [...fr().querySelectorAll('.board-edit-handle')].find((x) => x.dataset.handleOf === of && x.dataset.handle === id); if (!h) return null; const b = h.getBoundingClientRect()
      for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.5], [0.7, 0.5]]) { const x = b.left + b.width * fx, y = b.top + b.height * fy; if (x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y) === h) return [x, y] }
      return null },
    // The canvas panels a cap can select, in the order they are drawn.
    canvasKeys: () => [...fr().querySelectorAll('.board-canvas .board-edit-cap')].filter((c) => !c.closest('[hidden]')).map((c) => c.dataset.editItem),
    // No two cells of a region overlap (a resize must leave the board tiled).
    overlaps: () => { const out = []; for (const sel of ['.board-head', '.board-canvas']) { const cells = [...fr().querySelectorAll(sel + ' > .board-cell')].map((c) => ({ k: c.dataset.cell, b: box(c) })); for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) if (meets(cells[i].b, cells[j].b) && Math.min(cells[i].b.x + cells[i].b.w, cells[j].b.x + cells[j].b.w) - Math.max(cells[i].b.x, cells[j].b.x) > 1 && Math.min(cells[i].b.y + cells[i].b.h, cells[j].b.y + cells[j].b.h) - Math.max(cells[i].b.y, cells[j].b.y) > 1) out.push(cells[i].k + '/' + cells[j].k) } return out },
    // The slots of a region's grid that no cell covers, counted from the cells' own placement (what the engine wrote).
    holes: (sel) => { const r = fr().querySelector(':scope > ' + sel); if (!r) return 0; const cols = Number(r.dataset.boardCols) || 1
      const cells = [...r.querySelectorAll(':scope > .board-cell')].map((c) => { const [x, w] = c.style.getPropertyValue('--board-cell-col').split('/ span').map((v) => parseInt(v, 10)); const [y, h] = c.style.getPropertyValue('--board-cell-row').split('/ span').map((v) => parseInt(v, 10)); return { x: x - 1, y: y - 1, w, h } })
      const rows = Math.max(0, ...cells.map((c) => c.y + c.h)); let n = 0
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!cells.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)) n++
      return n },
    has: (key) => [...fr().querySelectorAll('.board-widget')].some((w) => w.dataset.item === key),
    // Every panel drawn taller than its own box: a widget frame's in-flow child (the pane) whose foot or top runs past
    // the frame's, to 0.5 px. A pane that cannot shrink to the box its role gives it spills out of it, past the end of
    // the box a cap, a handle and the cell's stack are measured on, over whatever stands below it.
    spills: () => [...fr().querySelectorAll('.board-head .board-widget, .board-canvas .board-widget')].filter((w) => !w.closest('[hidden]')).flatMap((w) => { const q = w.getBoundingClientRect(); if (!q.height) return []
      return [...w.children].filter((k) => !/^(absolute|fixed)$/.test(getComputedStyle(k).position)).map((k) => k.getBoundingClientRect()).filter((r) => r.height && (r.bottom > q.bottom + 0.5 || r.top < q.top - 0.5)).map((r) => w.dataset.item + ' ' + Math.round(r.height) + ' px in its ' + Math.round(q.height) + ' px box') }),
    // How far each panel's in-flow content reaches below its own box's top, by panel with a pane: the spill control's measure of a
    // pane's floor (its box held to nothing) and of its content height (the pane held there). plant(room) holds each
    // named box to its height (the control's planted squeeze); plant() lets them go.
    reach: () => Object.fromEntries([...fr().querySelectorAll('.board-head .board-widget, .board-canvas .board-widget')].filter((w) => !w.closest('[hidden]') && w.querySelector(':scope > .pane-frame')).map((w) => { const t = w.getBoundingClientRect().top
      return [w.dataset.item, Math.max(0, ...[...w.children].filter((k) => !/^(absolute|fixed)$/.test(getComputedStyle(k).position)).map((k) => k.getBoundingClientRect().bottom - t))] })),
    plant: (room = []) => { fr().querySelectorAll('[data-be-plant]').forEach((w) => { w.removeAttribute('data-be-plant'); w.style.removeProperty('--be-plant') })
      for (const [k, h] of room) fr().querySelectorAll('.board-head .board-widget, .board-canvas .board-widget').forEach((w) => { if (w.dataset.item === k) { w.setAttribute('data-be-plant', ''); w.style.setProperty('--be-plant', h + 'px') } })
      return room.length },
    // OUTSIDE EDIT MODE. What the board says of itself, and where a panel's own title bar can be pressed: a point of the
    // bar that is the bar's own on screen and no control of it, and the middle of another panel to carry it to.
    live: () => ({ canvas: fr().querySelector(':scope > .board-canvas')?.hasAttribute('data-board-live') === true, head: !!fr().querySelector(':scope > .board-head[data-board-live], :scope > .board-head[data-edit-tier]'), dragging: fr().hasAttribute('data-board-dragging'), caps: fr().querySelectorAll('.board-edit-cap').length }),
    livePair: () => { const CONTROL = 'button, a, input, select, textarea, label, summary, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])'
      const frames = [...fr().querySelectorAll('.board-canvas .board-widget')].filter((w) => !w.hidden && w.getBoundingClientRect().height > 60 && w.getBoundingClientRect().width > 120)
      const press = (w) => { const bar = w.querySelector('.pane-head, .panel-header, .od-titlerow, .recall-head'); if (!bar) return null; const b = bar.getBoundingClientRect()
        for (let x = b.left + 8; x < b.right - 8; x += 10) { const y = b.top + b.height / 2; const t = document.elementFromPoint(x, y); if (t && bar.contains(t) && !(t.closest(CONTROL) && bar.contains(t.closest(CONTROL))) && y > 0 && y < innerHeight) return [x, y] }
        return null }
      // The middle of what can be SEEN of a panel (the canvas clips a panel taller than itself), well clear of the canvas's
      // own edge: a point on the edge's band means "a row of its own", and one pixel past it is not the canvas at all.
      const middle = (w) => { const q = w.getBoundingClientRect(), c = w.closest('.board-canvas').getBoundingClientRect(); const top = Math.max(q.top, c.top + 20), bottom = Math.min(q.bottom, c.bottom - 20, innerHeight - 4); if (bottom - top < 12) return null
        for (const f of [0.5, 0.42, 0.58, 0.65]) { const pt = [q.left + q.width / 2, top + (bottom - top) * f]; const t = document.elementFromPoint(pt[0], pt[1]); if (t && w.contains(t) && !t.closest('.pane-head, .panel-header, .od-titlerow, .recall-head, .pane-tabs')) return pt } return null }
      for (const a of frames) { const from = press(a); if (!from) continue
        for (const b of [...frames].reverse()) { if (b === a) continue; const to = middle(b); if (to) return { from, to, a: a.dataset.item, b: b.dataset.item } } }
      return null },
    hoverPoint: (key) => { const w = [...fr().querySelectorAll('.board-canvas .board-widget')].find((x) => x.dataset.item === key); if (!w) return null; const q = w.getBoundingClientRect(); for (const f of [0.5, 0.6, 0.4, 0.7]) { const pt = [q.left + q.width / 2, q.top + q.height * f]; const t = document.elementFromPoint(pt[0], pt[1]); if (t && w.contains(t)) return pt } return null },
    clearToasts: () => { const xs = [...document.querySelectorAll('.ui-toast button')].filter((b) => !b.classList.contains('ui-toast-action')); for (const b of xs) b.click(); return xs.length },
    undoToast: () => { const b = [...document.querySelectorAll('.ui-toast-action')].reverse().find((x) => (x.textContent ?? '').trim().startsWith('Undo')); return b ? box(b) : null },
    // The canvas after a resize: it does not scroll sideways, and no cell holds content wider than itself.
    squeezed: () => { const c = fr().querySelector(':scope > .board-canvas'); const wide = [...c.querySelectorAll(':scope > .board-cell')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.dataset.cell); return { sideways: c.scrollWidth > c.clientWidth + 1, wide } },
    seam: () => !!fr().querySelector(':scope > [role="separator"].board-head-seam'),
    seamBox: () => box(fr().querySelector(':scope > [role="separator"].board-head-seam')),
    // With the divider dragged: where it is, and what is topmost at its centre where that is inside the strip's box.
    seamOver: () => { const el = fr().querySelector(':scope > .board-head-seam'); const b = box(el), s = box(strip()); const x = b.x + b.w / 2, y = b.y + b.h / 2; const inStrip = y > s.y + 1 && y < s.y + s.h - 1; const t = document.elementFromPoint(x, y); return { y: b.y, inStrip, seamOnTop: !!t && (t === el || el.contains(t)), stripOnTop: !!t && !!strip().contains(t) } },
    board: () => fr().querySelector('.board-canvas')?.getAttribute('data-board') + '|' + [...fr().querySelectorAll('.board-widget')].map((w) => w.dataset.item).join(','),
  }
  return 1
})()`
const same = (p, q) => (p == null && q == null) || (p && q && Math.abs(p.x - q.x) <= 0.5 && Math.abs(p.y - q.y) <= 0.5 && Math.abs(p.w - q.w) <= 0.5 && Math.abs(p.h - q.h) <= 0.5)
const fmt = (b) => (b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}` : 'none')

async function openPage(route, frame, size, css = null, locale = 'en') {
  const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
  const call = (m, p) => browser.call(m, p, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await call('Emulation.setDeviceMetricsOverride', metrics(size))
  await call('Page.navigate', { url: `${origin}/probe-blank` })
  await sleep(300)
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace', ${JSON.stringify(route === 'chat' ? 'msg' : 'dx')}); localStorage.setItem('nexus.features.v1', ${JSON.stringify(FEATURES)}); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale', ${JSON.stringify(locale)}); localStorage.setItem('nexus-ui-scale-mode', '"100"'); localStorage.setItem('nexus.firstRunDismissed','1'); 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  let ok = false
  for (let i = 0; i < 160 && !ok; i++) {
    await sleep(250)
    ok = await evaluate(`${HELPERS(frame)} && window.__be.ready()`).catch(() => false)
  }
  if (ok && css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  if (ok) await sleep(1200)
  const click = async (b) => {
    const [x, y] = [b.x + b.w / 2, b.y + b.h / 2]
    for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await sleep(250)
  }
  /** `mods`: CDP's bits (2 Ctrl, 8 Shift). */
  const key = async (k, code, vk, mods = 0) => {
    for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers: mods })
    await sleep(150)
  }
  return { ok, evaluate, call, click, key, close: () => browser.call('Target.closeTarget', { targetId }) }
}

/** Open the Boards menu and press "Edit this board…", as an operator does. False where edit mode did not begin. */
/** What stood over the menu's item where a click on it did not begin edit mode, or null. */
let coveredItem = null
/** How the Boards menu opened for the last enterEdit: whole (nothing capped) or not, and the wheel turns its row took. */
let boardsMenu = null
async function enterEdit(p) {
  coveredItem = null
  boardsMenu = null
  const menu = await p.evaluate('window.__be.menu()')
  if (!menu) return false
  await p.click(menu)
  let item = null
  for (let i = 0; i < 20 && !item; i++) { await sleep(100); item = await p.evaluate('window.__be.item()') }
  if (!item) return false
  boardsMenu = { whole: await p.evaluate(`(() => { const m = document.querySelector('[role="menu"]'); return m ? m.scrollHeight <= m.clientHeight + 1 : null })()`), wheels: 0 }
  // As an operator does with a capped menu: the wheel over it until the row is in sight, then a click where it is.
  for (let i = 0; i < 20; i++) {
    const v = await p.evaluate('window.__be.itemView()')
    if (!v || v.inside) break
    boardsMenu.wheels++
    await p.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: v.menu.x + v.menu.w / 2, y: v.menu.y + v.menu.h / 2, deltaX: 0, deltaY: v.item.y > v.menu.y ? 60 : -60 })
    await sleep(100)
  }
  item = await p.evaluate('window.__be.item()')
  if (!item) return false
  await p.click(item)
  for (let i = 0; i < 12; i++) { if (await p.evaluate('window.__be.editing()')) break; await sleep(100) }
  // A click on the item that began nothing is a red (nothing is drawn through a menu, so nothing should take it); the
  // item is still the keyboard's: Enter on it, so the rest of the case runs.
  if (!(await p.evaluate('window.__be.editing()')) && (await p.evaluate('window.__be.item()'))) {
    // Said, with what took the click.
    coveredItem = await p.evaluate(`(() => { const b = window.__be.item(); const t = document.elementFromPoint(b.x + b.w / 2, b.y + b.h / 2); return { text: t?.textContent?.trim().slice(0, 24) ?? null, cls: String(t?.className ?? '').slice(0, 60) } })()`)
    await p.evaluate(`(() => { const i = [...document.querySelectorAll('[role="menuitem"]')].find((x) => /Edit this board/.test(x.textContent ?? '')); i?.focus(); return 1 })()`)
    await p.key('Enter', 'Enter', 13)
  }
  for (let i = 0; i < 20; i++) { if (await p.evaluate('window.__be.editing()')) break; await sleep(100) }
  await sleep(400)
  return p.evaluate('window.__be.editing()')
}

/** Every command's class, from the census's registry (src/census/census.commands.ts, which a test holds complete
 *  against api.ts): 'transmit', 'hardware', 'outward' or 'read'. */
const COMMAND_CLASS = Object.fromEntries([...(await readFile(join(UI, 'src', 'census', 'census.commands.ts'), 'utf8')).matchAll(/^\s+(\w+): '(transmit|hardware|outward|read)',/gm)].map((m) => [m[1], m[2]]))
const callName = (c) => c.replace(/×\d+$/, '')
/** A list of calls ("name×n name×n") with the app's background reads taken out: what is left is what a key asked the
 *  radio for. A background read is a command the registry classes 'read' (asks and changes nothing), whatever its name
 *  and however long its period: a status poll slower than the quiet window below is not something a key asked for. */
const BACKGROUND_READ = (c) => COMMAND_CLASS[callName(c)] === 'read'
/** A CALL THAT KEYS, ARMS, TUNES, SENDS OR STOPS IS NEVER LEFT OUT, whatever its name begins with and however often the
 *  screen makes it by itself: a periodic call on the transmit path must not be able to hide one a key made. Nor is a
 *  call the registry classes 'transmit'. */
const TX_PATH = /ptt|^setTx|halt|^send|^stop|^start|abort|tune|power|^key|cq/i
const onTxPath = (c) => TX_PATH.test(c) || COMMAND_CLASS[callName(c)] === 'transmit'
const keyDriven = (calls) => calls.split(' ').filter((c) => c && (onTxPath(c) || !BACKGROUND_READ(c))).join(' ')
// ITS CONTROL, pure: two polls in the window change nothing, and one more call the key made still does; the shared
// log's status poll (read) is left out, and beside it a CQ (transmit) and a Sub read (hardware, a read in name only)
// are not; the registry was read (an empty table would leave everything in, or nothing).
const talkKeyControl = keyDriven('getTxPower×1 getSatTransponder×1') === 'getTxPower×1' && keyDriven('getSatTransponder×1 readRotator×2 setTxEnabled×1') === 'setTxEnabled×1' && keyDriven('readRotator×1 setPtt×1 setTxEnabled×1') !== keyDriven('setTxEnabled×1') && keyDriven('setPtt×2') === 'setPtt×2' && keyDriven('sharedLogOverview×1') === '' && keyDriven('sharedLogOverview×1 callCq×1 readSubReceiver×1') === 'callCq×1 readSubReceiver×1' && Object.keys(COMMAND_CLASS).length > 500

/** A point held inside the window, three pixels clear of its edge. */
const inWindow = ([x, y], size) => [Math.min(size.w - 3, Math.max(3, x)), Math.min(size.h - 3, Math.max(3, y))]
const shotHandle = new Set()
/** BOARDEDIT_SHOTS=<dir>: a picture of the page as it stands, for a person to look at. */
async function shoot(p, file) {
  const shot = await p.call('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(process.env.BOARDEDIT_SHOTS, `${file}.png`.toLowerCase()), Buffer.from(shot.data, 'base64'))
}

const reds = []
let never = 0
const red = (line) => { reds.push(line); console.log('RED ' + line) }
const t0 = Date.now()
let rows = 0
let gearRows = 0
let handlesDragged = 0
let liveRows = 0
let liveDrops = 0
let liveResizes = 0
let holeRows = 0
/** The spill check (s): rows it ran on, rows its planted control held on both sides, rows VFO B itself squeezed a panel
 *  on, and the rows where it squeezed nothing though the window is not one of SQUEEZE_FREE. */
let spillRows = 0
let spillCaught = 0
let spillSqueezed = 0
const spillNoSqueeze = []
let carried = 0
let parkedRows = 0
let enterAsks = 0
let enterTx = 0
let scrolledRows = 0
let drops = 0
let handleMoves = 0
/** #717: rows where the panels' ✕ were read with the palette open, and how many ✕ were read there. */
let xRows = 0
let xChecked = 0

for (const [name, route, frame] of VIEWS) for (const size of RUN_SIZES) {
  const at = `${name} ${size.name ?? `${size.w}×${size.h}`}`
  const p = await openPage(route, frame, size)
  try {
    if (!p.ok) { never++; console.log(`NEVER DREW ${at}`); continue }
    rows++
    const before = await p.evaluate('window.__be.boxes()')
    // What Esc asks for on this screen with the keyboard on the page, before edit mode.
    const stops = async () => JSON.stringify(Object.entries(await p.evaluate('globalThis.__stops()')).sort())
    const delta = (a, b) => { const [x, y] = [Object.fromEntries(JSON.parse(a)), Object.fromEntries(JSON.parse(b))]; return Object.keys(y).filter((k) => y[k] !== (x[k] ?? 0)).map((k) => `${k}×${y[k] - (x[k] ?? 0)}`).sort().join(' ') }
    await p.evaluate('document.activeElement?.blur?.(); 1')
    // What this screen asks the radio for with nobody touching it (its own periodic reads): learned over a quiet 1.6 s,
    // and left out of what a key is held to have asked for.
    const quiet0 = await p.evaluate('globalThis.__calls()')
    await sleep(1600)
    const quiet1 = await p.evaluate('globalThis.__calls()')
    const idle = new Set(Object.keys(quiet1).filter((k) => quiet1[k] !== (quiet0[k] ?? 0) && !onTxPath(k)))
    const byKey = (calls) => keyDriven(calls).split(' ').filter((c) => c && !idle.has(c.replace(/×\d+$/, ''))).join(' ')
    const s0 = await stops()
    await p.key('Escape', 'Escape', 27)
    const s1 = await stops()
    const plainEsc = delta(s0, s1)
    // (g) Phone's talk key, held and released with the keyboard on the page, in the state that Esc left.
    const asks = async () => JSON.stringify(Object.entries(await p.evaluate('globalThis.__calls()')).sort())
    // Only what the key asked for: the app's periodic reads (the rotor, a satellite's transponder, any get/read/list)
    // land in the same window by chance and are not the key's.
    const space = async () => { const c0 = await asks(); await p.key(' ', 'Space', 32); await sleep(300); return byKey(delta(c0, await asks())) }
    const spacePlain = frame === 'phone' ? await space() : null
    // (o) What Enter asks for in the dock, outside edit mode: on its first button, and in its first text box.
    // WITH TX ENABLED, so the dock's keys are live and ask the radio for what they send (with TX off most are inert and
    // there would be nothing to compare); put back off afterwards.
    const enterOn = async () => {
      const out = {}
      // (FT, Tempo, Phone and CW. The other digital screens read their engine's own state the moment TX is on, and this
      // probe's stub has none to give them: they are compared with TX off, and the probe says so.)
      const txOn = ['ft', 'tempo', 'phone', 'cw'].includes(frame)
      if (txOn) await p.evaluate('globalThis.__push({ txEnabled: true })')
      await sleep(250)
      const btn = await p.evaluate('window.__be.dockButton()')
      if (btn) { const c0 = await asks(); await p.key('Enter', 'Enter', 13); await sleep(250); out[`button "${btn}"`] = byKey(delta(c0, await asks())) }
      const box = await p.evaluate('window.__be.dockInput()')
      if (box) { await p.call('Input.insertText', { text: 'K' }); const c0 = await asks(); await p.key('Enter', 'Enter', 13); await sleep(450); out[`box "${box}"`] = byKey(delta(c0, await asks())); await p.evaluate('window.__be.clearInput()') }
      await p.evaluate('document.activeElement?.blur?.(); 1')
      if (txOn) await p.evaluate('globalThis.__push({ txEnabled: false })')
      await sleep(200)
      return out
    }
    // (Twice: the first press can change what the next one does, a call typed for the first time. The second is the one
    // compared, taken with the dock in the state the check in edit mode will find it in.)
    await enterOn()
    const enterPlain = await enterOn()
    if (!(await enterEdit(p))) { red(`${at}: edit mode did not begin from Boards ▸ Edit this board…` + (process.env.BOARDEDIT_DEBUG === '1' ? ' ' + JSON.stringify(await p.evaluate(`({ menu: window.__be.menu(), item: window.__be.item(), off: window.__be.itemOff(), items: [...document.querySelectorAll('[role="menuitem"]')].length, top: (() => { const b = window.__be.menu(); if (!b) return null; const t = document.elementFromPoint(b.x + b.w / 2, b.y + b.h / 2); return t?.className })(), vw: innerWidth, vh: innerHeight })`)) : '')); continue }
    console.log(`${at}: Boards menu ${boardsMenu?.whole ? 'opened whole' : 'opened capped'}; Edit this board… took ${boardsMenu?.wheels ?? '?'} turns of the wheel`)
    if (coveredItem) red(`${at}: a click on "Edit this board…" did not begin edit mode: ${JSON.stringify(coveredItem)}`)
    const inEdit = await p.evaluate('window.__be.boxes()')
    for (const part of ['stop', 'strip', 'dock', 'row', 'frame']) if (!same(before[part], inEdit[part])) red(`${at}: entering edit mode moved the ${part}: ${fmt(before[part])} → ${fmt(inEdit[part])}`)
    const stop = await p.evaluate('window.__be.stop()')
    if (!stop.whole || !stop.top) red(`${at}: in edit mode Stop TX is ${!stop.whole ? 'not whole in the window' : 'covered'}`)
    // …and wherever the frame is scrolled to, where it scrolls (the smallest window): a quarter, half, three quarters
    // and the end of its range. The caps and the guide scroll under the parked strip; Stop TX stays whole and on top.
    {
      const range = await p.evaluate('window.__be.scrollTo(0)')
      if (range > 4) {
        for (const f of [0.25, 0.5, 0.75, 1]) {
          await p.evaluate(`window.__be.scrollTo(${f})`)
          await sleep(120)
          const st = await p.evaluate('window.__be.stop()')
          if (!st.whole || !st.top) red(`${at}: in edit mode with the frame scrolled ${Math.round(f * 100)} % of ${range} px, Stop TX is ${!st.whole ? 'not whole in the window' : 'covered'}`)
          const cp = await p.evaluate('window.__be.caps()')
          if (cp.out.length) red(`${at}: with the frame scrolled ${Math.round(f * 100)} %, caps are painted over the strip or the dock: ${cp.out.join(', ')}`)
        }
        scrolledRows++
        await p.evaluate('window.__be.scrollTo(0)')
        await sleep(120)
      }
    }
    const caps = await p.evaluate('window.__be.caps()')
    if (caps.n === 0) red(`${at}: no cap was drawn`)
    if (caps.out.length) red(`${at}: caps outside their widget's box, or meeting the strip or the dock: ${caps.out.join(', ')}`)
    if (caps.inChrome) red(`${at}: the strip or the dock holds a cap or is inert`)
    if (caps.radioX) red(`${at}: the radio line offers a ✕`)
    const done = await p.evaluate('window.__be.done()')
    if (!done.whole || !done.top) red(`${at}: Done is ${!done.box ? 'not drawn' : !done.whole ? `not whole in the window (${fmt(done.box)})` : 'covered'}`)
    // As tall as the row's own buttons (the Help chip): the same target the row gives everything else.
    if (done.box && done.chip != null && done.box.h < done.chip - 0.5) red(`${at}: Done is ${done.box.h} px tall, the row's buttons ${done.chip} px`)
    // BOARDEDIT_SHOTS=<dir>: a picture of each screen in edit mode, for a person to look at.
    if (process.env.BOARDEDIT_SHOTS) {
      await p.evaluate('window.__be.focusCap()')
      const shot = await p.call('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(process.env.BOARDEDIT_SHOTS, `edit-${name}-${size.w}x${size.h}.png`.toLowerCase()), Buffer.from(shot.data, 'base64'))
    }
    // (g) …and with the keyboard on a cap, in the same state: the same asks.
    if (frame === 'phone') {
      if (!(await p.evaluate('window.__be.focusCap()'))) red(`${at}: the case is vacuous: no cap took the keyboard for the talk key`)
      const spaceEdit = await space()
      if (!spacePlain) red(`${at}: the case is vacuous: Space asked the radio for nothing outside edit mode`)
      if (spaceEdit !== spacePlain) red(`${at}: Space on a cap asked for [${spaceEdit}], and on the page before edit mode for [${spacePlain}]`)
      if (!(await p.evaluate('window.__be.editing()'))) red(`${at}: Space left edit mode`)
      console.log(`${at}: Space asks [${spaceEdit}] on a cap, [${spacePlain}] before edit mode`)
    }
    // (e) Esc with the keyboard on a cap: one halt, and still editing.
    if (process.env.BOARDEDIT_DEBUG === '1') { await p.evaluate('window.__BE_DEBUG = true'); console.log('DEBUG', JSON.stringify((await p.evaluate('window.__be.caps()')).out)) }
    const focused = await p.evaluate('window.__be.focusCap()')
    if (!focused) red(`${at}: no cap took the keyboard`)
    await p.key('Escape', 'Escape', 27)
    const editEsc = delta(s1, await stops())
    if (editEsc !== plainEsc) red(`${at}: Esc on a cap asked for [${editEsc}], and on the page before edit mode for [${plainEsc}]`)
    if (['ft', 'tempo', 'phone', 'cw'].includes(frame) && !/haltTx×1/.test(editEsc)) red(`${at}: Esc on a cap did not halt once: [${editEsc}]`)
    if (!(await p.evaluate('window.__be.editing()'))) red(`${at}: Esc left edit mode`)
    // (h) Edits in the canvas, from the keyboard: nothing of the transmit chrome moves.
    let canvasKey = null
    let paletteOpened = false
    {
      const target = await p.evaluate('window.__be.focusCanvasCap()')
      canvasKey = target
      let changed = 0
      const steps = [['a width step', 'ArrowRight', 'ArrowRight', 39, 8], ['a width step back', 'ArrowLeft', 'ArrowLeft', 37, 8], ['a height step', 'ArrowDown', 'ArrowDown', 40, 8], ['a removal', 'Delete', 'Delete', 46, 0], ['its undo', 'z', 'KeyZ', 90, 2]]
      for (const [what, k, code, vk, mods] of target ? steps : []) {
        const was = await p.evaluate('window.__be.arrangement()')
        // After a removal the keyboard is on the panel next to where it stood; Undo is pressed there.
        if (what !== 'its undo') await p.evaluate(`window.__be.focusCanvasCap(${JSON.stringify(target)})`)
        await p.key(k, code, vk, mods)
        await sleep(450)
        if ((await p.evaluate('window.__be.arrangement()')) !== was) changed++
        const now = await p.evaluate('window.__be.boxes()')
        for (const part of ['stop', 'strip', 'dock', 'row']) if (!same(inEdit[part], now[part])) red(`${at}: ${what} on "${target}" moved the ${part}: ${fmt(inEdit[part])} → ${fmt(now[part])}`)
        const st = await p.evaluate('window.__be.stop()')
        if (!st.whole || !st.top) red(`${at}: after ${what} Stop TX is ${!st.whole ? 'not whole in the window' : 'covered'}`)
      }
      if (!target) red(`${at}: no canvas panel took the keyboard`)
      else if (changed < 2) red(`${at}: the case is vacuous: ${changed} of the canvas edits on "${target}" changed the board`)
    }
    // (o) Enter in the dock with a panel selected: the same asks as before edit mode.
    {
      await p.evaluate('window.__be.focusCanvasCap()')
      const sel = await p.evaluate('window.__be.selected()')
      if (!sel) red(`${at}: the case is vacuous: no panel is selected for the Enter check`)
      const enterEdit = await enterOn()
      for (const k of Object.keys(enterPlain)) {
        if (enterEdit[k] !== enterPlain[k]) red(`${at}: with "${sel}" selected, Enter on the dock's ${k} asked for [${enterEdit[k]}], and before edit mode for [${enterPlain[k]}]`)
        if (enterPlain[k]) enterAsks++
        if (enterPlain[k] && TX_PATH.test(enterPlain[k])) enterTx++
      }
      console.log(`${at}: Enter in the dock, TX ${['ft', 'tempo', 'phone', 'cw'].includes(frame) ? 'enabled' : 'off (no engine state in this stub)'}: ${Object.keys(enterPlain).map((k) => `${k} [${enterPlain[k]}]`).join('; ') || 'no control'}`)
      if (!(await p.evaluate('window.__be.editing()'))) red(`${at}: Enter in the dock left edit mode`)
      if ((await p.evaluate('window.__be.selected()')) !== sel) red(`${at}: Enter in the dock changed the selection`)
    }
    // (l) The handles of a selected panel, each dragged far past both its limits with the real mouse.
    {
      const keys = await p.evaluate('window.__be.canvasKeys()')
      const was = await p.evaluate('window.__be.boxes()')
      const m = (type, [mx, my], buttons, modifiers = 0) => p.call('Input.dispatchMouseEvent', { type, x: mx, y: my, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse', modifiers })
      let moved = 0
      let drawn = 0
      // (Two panels a screen: every handle of each, both ways. A third adds a third of the probe's time and no new case.)
      for (const key of keys.slice(0, 2)) {
        if ((await p.evaluate(`window.__be.focusCap(${JSON.stringify(key)})`)) !== key) continue
        await sleep(150)
        const hs = await p.evaluate('window.__be.handles()')
        drawn += hs.length
        for (const h of hs) {
          if (h.of !== key) red(`${at}: a handle of "${h.of}" is drawn while "${key}" is selected`)
          if (h.region === 'OUTSIDE') red(`${at}: the ${h.id} handle of "${key}" is outside the head and the canvas`)
          if (h.live) red(`${at}: the ${h.id} handle of "${key}" is the thin one, in edit mode`)
          if (Math.min(h.box.w, h.box.h) < 23.5) red(`${at}: the ${h.id} handle of "${key}" is ${fmt(h.box)}: under 24 px to hit`)
          if (h.over) red(`${at}: the ${h.id} handle of "${key}" is painted over the strip or the dock`)
        }
        for (const h0 of hs.filter((h) => !h.fixed)) {
          for (const dir of [1, -1]) {
            const pt = await p.evaluate(`window.__be.handlePoint(${JSON.stringify(key)}, ${JSON.stringify(h0.id)})`)
            // (A handle under a parked strip or dock, or scrolled out of the window, cannot be pressed: not a red.)
            if (!pt) continue
            // (Held inside the window: a pointer taken out of it is a drag dropped, which is the page's own guard and
            // not what is read here. The window's edge is far past every limit.)
            const far = (k) => inWindow(h0.axis === 'x' ? [pt[0] + dir * k, pt[1]] : h0.axis === 'y' ? [pt[0], pt[1] + dir * k] : [pt[0] + dir * k, pt[1] + dir * k], size)
            const before = await p.evaluate('window.__be.arrangement()')
            // (Every other drag holds Shift: the whole line.)
            const mods = handlesDragged % 4 === 3 ? 8 : 0
            await m('mouseMoved', pt, 0); await m('mousePressed', pt, 1, mods)
            for (const k of [40, 200, 900, 3000]) { await m('mouseMoved', far(k), 1, mods); await sleep(40) }
            const held = await p.evaluate('window.__be.boxes()')
            for (const part of ['stop', 'strip', 'dock']) if (!same(was[part], held[part])) red(`${at}: with the ${h0.id} handle of "${key}" held, the ${part} moved before the drop: ${fmt(was[part])} → ${fmt(held[part])}`)
            const mid = (await p.evaluate('window.__be.handles()')).find((h) => h.id === h0.id)
            if (mid && !(mid.words ?? '').trim()) red(`${at}: the ${h0.id} handle of "${key}", held, says nothing of what the release would leave`)
            if (mid?.over) red(`${at}: the ${h0.id} handle of "${key}", dragged, is painted over the strip or the dock`)
            const st0 = await p.evaluate('window.__be.stop()')
            if (!st0.top) red(`${at}: with the ${h0.id} handle of "${key}" held, Stop TX is covered`)
            // BOARDEDIT_SHOTS: one picture a screen of a handle held at its limit, with its readout.
            if (process.env.BOARDEDIT_SHOTS && !shotHandle.has(at) && mid?.words) { shotHandle.add(at); await shoot(p, `handle-${name}-${size.w}x${size.h}`) }
            await m('mouseReleased', far(3000), 0, mods)
            await sleep(350)
            handlesDragged++
            if ((await p.evaluate('window.__be.arrangement()')) !== before) moved++
            const now = await p.evaluate('window.__be.boxes()')
            for (const part of ['stop', 'strip', 'dock', 'row']) if (!same(was[part], now[part])) red(`${at}: the ${h0.id} handle of "${key}" dragged to its limit moved the ${part}: ${fmt(was[part])} → ${fmt(now[part])}`)
            const st = await p.evaluate('window.__be.stop()')
            if (!st.whole || !st.top) red(`${at}: after the ${h0.id} handle of "${key}", Stop TX is ${!st.whole ? 'not whole in the window' : 'covered'}`)
            const sq = await p.evaluate('window.__be.squeezed()')
            if (sq.sideways) red(`${at}: after the ${h0.id} handle of "${key}" at its limit the canvas scrolls sideways`)
            if (sq.wide.length) red(`${at}: after the ${h0.id} handle of "${key}" at its limit, content is wider than its cell: ${sq.wide.join(', ')}`)
            const ov = await p.evaluate('window.__be.overlaps()')
            if (ov.length) red(`${at}: after the ${h0.id} handle of "${key}" at its limit, cells overlap: ${ov.join(', ')}`)
            // The panel is still the selected one (its cap may have been drawn again): its handles are read afresh.
            if ((await p.evaluate(`window.__be.focusCap(${JSON.stringify(key)})`)) !== key) break
            await sleep(80)
          }
        }
      }
      if (keys.length && drawn === 0) red(`${at}: the case is vacuous: no handle was drawn for a selected panel`)
      // (On a window with no room to spare the engine takes no step either way: said, and held over the whole run below.)
      if (drawn && moved === 0) console.log(`${at}: note: no handle had room to move`)
      handleMoves += moved
    }
    // (s) The gap a removed panel leaves is closed (#587): VFO B off, back on, its edges to both limits.
    if ((frame === 'phone' || frame === 'cw') && (await p.evaluate(`window.__be.has('vfoB')`))) {
      const holes = () => p.evaluate(`({ head: window.__be.holes('.board-head'), canvas: window.__be.holes('.board-canvas') })`)
      const h0 = await holes()
      const step = async (what) => { const h = await holes(); if (h.head > h0.head || h.canvas > h0.canvas) red(`${at}: ${what}: a slot is left uncovered (head ${h0.head} → ${h.head}, canvas ${h0.canvas} → ${h.canvas})`) }
      const m = (type, [mx, my], buttons) => p.call('Input.dispatchMouseEvent', { type, x: mx, y: my, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
      if ((await p.evaluate(`window.__be.focusCap('vfoB')`)) === 'vfoB') {
        await p.key('Delete', 'Delete', 46)
        await sleep(450)
        if (await p.evaluate(`window.__be.has('vfoB')`)) console.log(`${at}: note: VFO B was not removed (it is part of this board)`)
        else {
          await step('VFO B removed')
          const added = await p.evaluate(`import('/src/components/boardEditSession.ts').then((mod) => (mod.addInBoardEdit('vfoB'), 1))`)
          await sleep(500)
          if (!added || !(await p.evaluate(`window.__be.has('vfoB')`))) red(`${at}: VFO B was not put back on the board`)
          else {
            await step('VFO B added back')
            // (s) The panel VFO B now stands over is squeezed toward its floor: it is drawn inside its own box, its rows
            // scrolling in its body, never spilling past the foot of the box (what a cap, a handle and the cell measure).
            const spilt = await p.evaluate('window.__be.spills()')
            if (spilt.length) red(`${at}: with VFO B back, a panel is drawn taller than its own box: ${spilt.join(', ')}`)
            // ITS CONTROL, two-sided, on every row the check runs on. A pane held at its content height (the regression:
            // one that will not shrink) must spill where the stack squeezes it, and the check must tell that apart from a
            // pane held as shipped, which shrinks into the same box. Where VFO B squeezes a panel the first side is read
            // there. And on every row the squeeze is also planted ABOVE the floors: each box whose pane has room between its
            // floor (the height it keeps, as shipped, in a box held to nothing) and its content height is held halfway
            // between the two. As shipped, nothing may spill out of that (the check under a squeeze); with the panes held at
            // their content height, every one of those boxes must spill (the control). Either side failing is red.
            const plant = (css) => p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'be-spill-ctl'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
            const unplant = () => p.evaluate(`(document.getElementById('be-spill-ctl')?.remove(), 1)`)
            const held = '.board-widget > .pane-frame { flex: 0 0 auto !important }'
            const reach = () => p.evaluate('window.__be.reach()')
            spillRows++
            await plant(held)
            await sleep(150)
            const squeezed = (await p.evaluate('window.__be.spills()')).length > 0
            const content = await reach()
            if (squeezed) spillSqueezed++
            else if (SQUEEZE_FREE.includes(size)) console.log(`${at}: note: VFO B squeezes nothing here (a big window: every box holds its content, by design), so the spill check is held by the planted squeeze alone`)
            else { spillNoSqueeze.push(at); console.log(`${at}: CONTROL FAILED: with VFO B back, panes held at their content height spilt nowhere, on a window where VFO B must squeeze a panel`) }
            await unplant()
            await plant('.board-head .board-widget, .board-canvas .board-widget { min-height: 0 !important; max-height: 0 !important }')
            await sleep(150)
            const floor = await reach()
            await unplant()
            const room = Object.keys(content).filter((k) => k in floor && content[k] - floor[k] >= 16).map((k) => [k, Math.round((floor[k] + content[k]) / 2)])
            await p.evaluate(`window.__be.plant(${JSON.stringify(room)})`)
            const planted = '[data-be-plant] { min-height: 0 !important; max-height: var(--be-plant) !important }'
            await plant(planted)
            await sleep(150)
            const shipped = await p.evaluate('window.__be.spills()')
            await unplant()
            await plant(planted + ' ' + held)
            await sleep(150)
            const heldOut = new Set((await p.evaluate('window.__be.spills()')).map((x) => x.split(' ')[0]))
            await unplant()
            await p.evaluate('window.__be.plant()')
            const missed = room.filter(([k]) => !heldOut.has(k)).map(([k]) => k)
            if (!room.length) console.log(`${at}: CONTROL FAILED: no pane has room between its floor and its content height, so no squeeze could be planted above the floors`)
            else if (missed.length) console.log(`${at}: CONTROL FAILED: panes held at their content height did not spill from the squeeze planted above their floors: ${missed.join(', ')}`)
            // The control held, so panes as shipped spilling from the same squeeze is the check catching the product: a
            // pane that will not shrink into a box above its own floor.
            else if (shipped.length) { spillCaught++; red(`${at}: panes as shipped spilt from a squeeze planted above their floors, where they must shrink into the box (a pane that will not shrink): ${shipped.join(', ')}`) }
            else { spillCaught++; console.log(`${at}: spill control: ${room.length} boxes held between floor and content (${room.map(([k, h]) => `${k} ${h} px`).join(', ')}): as shipped none spilt, held at content height all ${room.length} did${squeezed ? '; VFO B squeezed a panel too' : ''}`) }
            await unplant()
            await sleep(150)
            if ((await p.evaluate(`window.__be.focusCap('vfoB')`)) === 'vfoB') {
              await sleep(150)
              let widened = 0
              for (const h0b of (await p.evaluate('window.__be.handles()')).filter((h) => !h.fixed)) {
                for (const dir of [1, -1]) {
                  const pt = await p.evaluate(`window.__be.handlePoint('vfoB', ${JSON.stringify(h0b.id)})`)
                  if (!pt) continue
                  const far = (k) => inWindow(h0b.axis === 'y' ? [pt[0], pt[1] + dir * k] : [pt[0] + dir * k, pt[1]], size)
                  const before = await p.evaluate('window.__be.arrangement()')
                  await m('mouseMoved', pt, 0); await m('mousePressed', pt, 1)
                  for (const k of [60, 600, 3000]) { await m('mouseMoved', far(k), 1); await sleep(40) }
                  await m('mouseReleased', far(3000), 0)
                  await sleep(350)
                  if ((await p.evaluate('window.__be.arrangement()')) !== before) widened++
                  await step(`VFO B's ${h0b.id} edge dragged ${dir > 0 ? 'right/down' : 'left/up'} to its limit`)
                  if ((await p.evaluate(`window.__be.focusCap('vfoB')`)) !== 'vfoB') break
                  await sleep(80)
                }
              }
              console.log(`${at}: VFO B removed, added back and resized: ${widened} drags changed the board, no slot uncovered at any step`)
              holeRows++
            }
          }
        }
      }
    }
    // (m) A panel carried across the strip and the dock with the real mouse.
    {
      const pair = await p.evaluate('window.__be.dragPair()')
      if (!pair) console.log(`${at}: note: fewer than two canvas panels big enough to drag between`)
      else {
        const was = await p.evaluate('window.__be.boxes()')
        const c = await p.evaluate('window.__be.centres()')
        const m = (type, [mx, my], buttons) => p.call('Input.dispatchMouseEvent', { type, x: mx, y: my, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
        const carry = async (to) => { await m('mouseMoved', to, 1); await sleep(60); await m('mouseMoved', [to[0] + 2, to[1] + 1], 1); await sleep(60) }
        const over = async (what) => {
          const g = await p.evaluate('window.__be.ghosts()')
          const cc = await p.evaluate('window.__be.centres()')
          if (g.outside) red(`${at}: a ghost is drawn outside the head and the canvas while a panel is carried over ${what}`)
          if (g.n && g.meets) red(`${at}: the ghost meets the strip or the dock while a panel is carried over ${what}`)
          if (!cc.stopTop) red(`${at}: with a panel carried over ${what}, Stop TX is not the topmost thing at its own centre`)
          if (!cc.dockTop) red(`${at}: with a panel carried over ${what}, the dock is not topmost at its own place`)
          const now = await p.evaluate('window.__be.boxes()')
          for (const part of ['stop', 'strip', 'dock']) if (!same(was[part], now[part])) red(`${at}: carrying a panel over ${what} moved the ${part}`)
          return g
        }
        // To the dock and let go there: nothing is dropped.
        const b0 = await p.evaluate('window.__be.arrangement()')
        await m('mouseMoved', pair.from, 0); await m('mousePressed', pair.from, 1)
        await carry(c.stop)
        const gs = await over('Stop TX')
        if (gs.n) red(`${at}: a ghost is shown with the pointer on Stop TX (the strip is no place)`)
        await carry(c.dock)
        const gd = await over('the dock')
        if (gd.n) red(`${at}: a ghost is shown with the pointer on the dock (the dock is no place)`)
        await m('mouseReleased', c.dock, 0)
        await sleep(300)
        if ((await p.evaluate('window.__be.arrangement()')) !== b0) red(`${at}: a panel let go over the dock changed the board`)
        // Across the strip again and on to the other panel: a ghost in the canvas, and the drop changes the board.
        await m('mouseMoved', pair.from, 0); await m('mousePressed', pair.from, 1)
        await carry(c.stop)
        await carry(pair.to)
        const gp = await over(`the panel "${pair.b}"`)
        if (gp.n !== 1) red(`${at}: ${gp.n} ghosts with "${pair.a}" carried onto "${pair.b}"`)
        else carried++
        await m('mouseReleased', pair.to, 0)
        await sleep(450)
        const changed = (await p.evaluate('window.__be.arrangement()')) !== b0
        if (gp.n === 1 && !changed) console.log(`${at}: note: the drop of "${pair.a}" on "${pair.b}" was refused by the engine (no change)`)
        if (changed) drops++
        const now = await p.evaluate('window.__be.boxes()')
        for (const part of ['stop', 'strip', 'dock', 'row']) if (!same(was[part], now[part])) red(`${at}: dropping "${pair.a}" on "${pair.b}" moved the ${part}: ${fmt(was[part])} → ${fmt(now[part])}`)
        if ((await p.evaluate('window.__be.ghosts()')).n) red(`${at}: a ghost is left after the drop`)
        // The panel dropped has the keyboard; Ctrl+Z there puts the board back for the checks that follow.
        if (changed) {
          if (!(await p.evaluate(`window.__be.capFocused(${JSON.stringify(pair.a)})`))) red(`${at}: the panel dropped ("${pair.a}") did not get the keyboard`)
          await p.evaluate(`window.__be.focusCap(${JSON.stringify(pair.a)})`)
          await p.key('z', 'KeyZ', 90, 2)
          await sleep(400)
          if ((await p.evaluate('window.__be.arrangement()')) !== b0) red(`${at}: Ctrl+Z after the drop did not put the board back`)
        }
      }
    }
    // (n) A point on a parked strip or dock, over the canvas.
    {
      const range = await p.evaluate('window.__be.scrollTop()')
      await sleep(150)
      const pt = await p.evaluate('window.__be.parkedPoint()')
      const pair = await p.evaluate('window.__be.dragPair()')
      if (pt && pair) {
        const m = (type, [mx, my], buttons) => p.call('Input.dispatchMouseEvent', { type, x: mx, y: my, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
        const b0 = await p.evaluate('window.__be.arrangement()')
        await m('mouseMoved', pair.from, 0); await m('mousePressed', pair.from, 1)
        await m('mouseMoved', [pair.from[0] + 12, pair.from[1] + 12], 1); await sleep(50)
        for (const d of [0, 2, 4]) { await m('mouseMoved', [pt[0] + d, pt[1]], 1); await sleep(60) }
        const g = await p.evaluate('window.__be.ghosts()')
        if (g.n) red(`${at}: a ghost is shown with the pointer on a strip or dock parked over the canvas, at ${pt.join(',')}`)
        await m('mouseReleased', pt, 0)
        await sleep(350)
        if ((await p.evaluate('window.__be.arrangement()')) !== b0) red(`${at}: a panel let go on a strip or dock parked over the canvas (at ${pt.join(',')}) changed the board`)
        const st = await p.evaluate('window.__be.stop()')
        if (!st.whole || !st.top) red(`${at}: after a drag onto a parked surface Stop TX is ${!st.whole ? 'not whole in the window' : 'covered'}`)
        parkedRows++
      } else if (range > 0 && process.env.BOARDEDIT_DEBUG === '1') console.log(`${at}: note: the frame scrolls ${range} px and no parked surface lies over the canvas`)
    }
    // (j) The palette.
    {
      const add = await p.evaluate('window.__be.add()')
      if (!add.whole || !add.top) red(`${at}: ＋ Add panel is ${!add.box ? 'not drawn' : !add.whole ? `not whole in the window (${fmt(add.box)})` : 'covered'}`)
      else {
        const was = await p.evaluate('window.__be.boxes()')
        await p.click(add.box)
        const pal = await p.evaluate('window.__be.palette()')
        if (!pal) red(`${at}: the palette did not open`)
        else {
          // #717: the drawer stands beside the board, never over a panel's ✕.
          const xs1 = await p.evaluate('window.__be.xsCovered()')
          xRows++; xChecked += xs1.n
          if (xs1.covered.length) red(`${at}: with the palette open, a panel's ✕ is under it: ${xs1.covered.join(', ')}`)
          // The board gives the drawer its room without clipping: no cell's content wider than its cell, no sideways
          // scroll, no two cells over each other.
          const sq = await p.evaluate('window.__be.squeezed()')
          if (sq.sideways) red(`${at}: with the palette open the canvas scrolls sideways`)
          if (sq.wide.length) red(`${at}: with the palette open, content is wider than its cell: ${sq.wide.join(', ')}`)
          const ov = await p.evaluate('window.__be.overlaps()')
          if (ov.length) red(`${at}: with the palette open, cells overlap: ${ov.join(', ')}`)
          if (pal.parent !== 'board-canvas' || !pal.inCanvas) red(`${at}: the palette is not inside the canvas's box (${fmt(pal.box)}, in ${pal.parent})`)
          if (pal.meets) red(`${at}: the palette meets the transmit strip or the dock`)
          if (pal.rows < 5) red(`${at}: the palette lists ${pal.rows} panels`)
          const chk = async (what) => {
            const now = await p.evaluate('window.__be.boxes()')
            for (const part of ['stop', 'strip', 'dock', 'row']) if (!same(was[part], now[part])) red(`${at}: ${what} moved the ${part}: ${fmt(was[part])} → ${fmt(now[part])}`)
            const st = await p.evaluate('window.__be.stop()')
            if (!st.whole || !st.top) red(`${at}: ${what}, Stop TX is ${!st.whole ? 'not whole in the window' : 'covered'}`)
          }
          await chk('with the palette open')
          if (process.env.BOARDEDIT_SHOTS) {
            const shot = await p.call('Page.captureScreenshot', { format: 'png' })
            await writeFile(join(process.env.BOARDEDIT_SHOTS, `palette-${name}-${size.w}x${size.h}.png`.toLowerCase()), Buffer.from(shot.data, 'base64'))
          }
          let added = null
          const row = await p.evaluate('window.__be.paletteRow()')
          const before = await p.evaluate('window.__be.board()')
          if (!row) red(`${at}: the palette offers nothing to add`)
          else {
            await p.click(row.box)
            await sleep(500)
            const after = await p.evaluate('window.__be.board()')
            if (after === before || !after.includes(row.widget)) red(`${at}: a click on the palette's row for "${row.widget}" did not add it`)
            await chk(`adding "${row.widget}" from the palette`)
            const xs3 = await p.evaluate('window.__be.xsCovered()')
            if (xs3.covered.length) red(`${at}: after adding "${row.widget}" with the palette open, a panel's ✕ is under it: ${xs3.covered.join(', ')}`)
            // The panel just added has the keyboard on its cap.
            if (!(await p.evaluate(`window.__be.capFocused(${JSON.stringify(row.widget)})`))) red(`${at}: the panel added from the palette ("${row.widget}") did not get the keyboard`)
            added = row.widget
          }
          if (!(await p.evaluate('window.__be.focusSearch()'))) red(`${at}: the palette's search box did not take the keyboard`)
          const e0 = await stops()
          await p.key('Escape', 'Escape', 27)
          const closed = !(await p.evaluate('window.__be.palette()'))
          if (!closed) red(`${at}: Esc did not close the palette`)
          else if (!(await p.evaluate('window.__be.addFocused()'))) red(`${at}: the keyboard did not go back to ＋ Add panel when the palette closed`)
          if (!/haltTx×1/.test(delta(e0, await stops()))) red(`${at}: Esc in the palette did not halt once`)
          if (!(await p.evaluate('window.__be.editing()'))) red(`${at}: Esc in the palette left edit mode`)
          // (k) With the drawer shut (it stood over the panel it had just added):
          if (added) {
            // Its ⚙ (a panel with options): the menu open, Stop TX is still on top and nothing moved.
            const gear = await p.evaluate(`window.__be.gear(${JSON.stringify(added)})`)
            if (added === 'clock' && !gear) red(`${at}: the clock has no ⚙`)
            if (gear) {
              await p.click(gear)
              const n = await p.evaluate('window.__be.menuOpen()')
              if (n < 3) red(`${at}: the ⚙ menu of "${added}" did not open (${n} entries)`)
              else {
                await chk(`with the ⚙ menu of "${added}" open`)
                gearRows++
              }
              await p.key('Escape', 'Escape', 27)
              await sleep(250)
              if (await p.evaluate('window.__be.menuOpen()')) red(`${at}: Esc did not close the ⚙ menu`)
            }
          }
          // The drawer's own ✕ shuts it, as before (#717 moved the drawer, not its controls).
          {
            const o = await p.evaluate('window.__be.add()')
            if (o.box) await p.click(o.box)
            const px = await p.evaluate('window.__be.paletteX()')
            if (!px) red(`${at}: the palette did not open again, or has no ✕`)
            else {
              await p.click(px)
              await sleep(200)
              if (await p.evaluate('window.__be.palette()')) red(`${at}: the palette's ✕ did not close it`)
            }
          }
          // Open again for the on-air check below: a transmission must shut it.
          const again = await p.evaluate('window.__be.add()')
          if (again.box) await p.click(again.box)
          paletteOpened = !!(await p.evaluate('window.__be.palette()'))
        }
      }
    }
    // (i) The head's divider dragged over the strip, with the real mouse.
    {
      const sb = await p.evaluate('window.__be.seamBox()')
      if (sb) {
        const [x, y] = [sb.x + sb.w / 2, sb.y + sb.h / 2]
        const was = await p.evaluate('window.__be.boxes()')
        const boardWas = await p.evaluate('window.__be.board()')
        const m = (type, yy, buttons) => p.call('Input.dispatchMouseEvent', { type, x, y: yy, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
        await m('mouseMoved', y, 0); await m('mousePressed', y, 1)
        for (const dy of [10, 20, 30]) { await m('mouseMoved', y + dy, 1); await sleep(60) }
        const over = await p.evaluate('window.__be.seamOver()')
        const now = await p.evaluate('window.__be.boxes()')
        const st = await p.evaluate('window.__be.stop()')
        if (Math.abs(over.y - sb.y) < 8) red(`${at}: the head's divider did not follow the pointer (${Math.round(over.y - sb.y)} px after 30)`)
        for (const part of ['stop', 'strip', 'dock']) if (!same(was[part], now[part])) red(`${at}: dragging the head's divider moved the ${part} before the drop: ${fmt(was[part])} → ${fmt(now[part])}`)
        if (!st.whole || !st.top) red(`${at}: with the head's divider dragged, Stop TX is ${!st.whole ? 'not whole in the window' : 'covered'}`)
        if (over.inStrip && (over.seamOnTop || !over.stripOnTop)) red(`${at}: the head's divider, dragged over the transmit strip, is painted over it`)
        const h0 = await stops()
        await p.key('Escape', 'Escape', 27)
        await m('mouseReleased', y + 30, 0)
        await sleep(300)
        if (!/haltTx×1/.test(delta(h0, await stops()))) red(`${at}: Esc during the divider's drag did not halt once`)
        if ((await p.evaluate('window.__be.board()')) !== boardWas) red(`${at}: a drag of the head's divider cancelled with Esc changed the board`)
        const back = await p.evaluate('window.__be.boxes()')
        for (const part of ['stop', 'strip', 'dock']) if (!same(was[part], back[part])) red(`${at}: after a cancelled drag of the head's divider the ${part} stands elsewhere`)
        if (process.env.BOARDEDIT_DEBUG === '1') console.log('DEBUG seam', JSON.stringify(over))
      }
    }
    // (f) On the air.
    const board = await p.evaluate('window.__be.board()')
    await p.evaluate('globalThis.__push({ transmitting: true, txEnabled: true })')
    await sleep(500)
    const air = await p.evaluate('({ caps: window.__be.caps(), stop: window.__be.stop(), seam: window.__be.seam(), editing: window.__be.editing() })')
    if (!air.editing) red(`${at}: a transmission ended edit mode`)
    if (air.caps.withX) red(`${at}: ${air.caps.withX} caps offer a ✕ on the air`)
    if (air.seam) red(`${at}: the head's divider is live on the air`)
    if (!paletteOpened) red(`${at}: the case is vacuous: the palette was not open when the transmission began`)
    else if (await p.evaluate('!!window.__be.palette()')) red(`${at}: the palette is open on the air`)
    if (!air.stop.whole || !air.stop.top) red(`${at}: on the air in edit mode Stop TX is ${!air.stop.whole ? 'not whole in the window' : 'covered'}`)
    // The keyboard on a canvas panel's cap, by its key: the one the canvas edits above were made on.
    const airKey = canvasKey ? await p.evaluate(`window.__be.focusCap(${JSON.stringify(canvasKey)})`) : null
    if (!airKey || airKey !== canvasKey) red(`${at}: the case is vacuous: on the air no cap took the keyboard (asked for "${canvasKey}", got "${airKey}")`)
    await p.key('Delete', 'Delete', 46)
    if ((await p.evaluate('window.__be.board()')) !== board) red(`${at}: Delete on the cap of "${airKey}" changed the board on the air`)
    if ((await p.evaluate('window.__be.focused()')) !== airKey) red(`${at}: the keyboard left the cap of "${airKey}" on the air`)
    // Esc on that cap, on the air: it halts, and edit mode is still on.
    const a0 = await stops()
    await p.key('Escape', 'Escape', 27)
    const airEsc = delta(a0, await stops())
    if (!/haltTx×1/.test(airEsc)) red(`${at}: on the air, Esc on the cap of "${airKey}" did not halt once: [${airEsc}]`)
    if (!(await p.evaluate('window.__be.editing()'))) red(`${at}: on the air, Esc left edit mode`)
    await p.evaluate('globalThis.__push({ transmitting: false })')
    await sleep(400)
    // TX ARMED AND NOT KEYED, still in edit mode: the bar says why the handles are paused, and Delete on the cap
    // removes nothing. (TX stays armed: (r) begins with it.)
    const armedWhy = await p.evaluate(`document.querySelector('.shell-edit-paused')?.textContent ?? ''`)
    if (!armedWhy.includes('TX is on: panels move when you turn TX off')) red(`${at}: in edit mode with TX armed and not keyed the bar does not say why nothing is applied ("${armedWhy}")`)
    if (airKey && (await p.evaluate(`window.__be.focusCap(${JSON.stringify(airKey)})`)) === airKey) {
      await p.key('Delete', 'Delete', 46)
      await sleep(200)
      if ((await p.evaluate('window.__be.board()')) !== board) red(`${at}: WITH TX ARMED, Delete on the cap of "${airKey}" changed the board in edit mode`)
    }
    // Done: everything where it was.
    const d = await p.evaluate('window.__be.done()')
    if (d.box) await p.click(d.box)
    await sleep(400)
    if (await p.evaluate('window.__be.editing()')) red(`${at}: Done did not leave edit mode`)
    const after = await p.evaluate('window.__be.boxes()')
    for (const part of ['stop', 'strip', 'dock', 'row', 'frame']) if (!same(before[part], after[part])) red(`${at}: after edit mode the ${part} stands elsewhere: ${fmt(before[part])} → ${fmt(after[part])}`)
    // (r) Outside edit mode, on the board of the operator's own that the edits above made.
    {
      const m = (type, [mx, my], buttons) => p.call('Input.dispatchMouseEvent', { type, x: mx, y: my, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
      const lv = await p.evaluate('window.__be.live()')
      if (!lv.canvas) red(`${at}: outside edit mode the operator's own board takes no gesture on its canvas`)
      if (lv.head) red(`${at}: outside edit mode the HEAD says it takes gestures (it stands over the transmit strip)`)
      if (lv.caps) red(`${at}: ${lv.caps} caps are left outside edit mode`)
      const pair = lv.canvas ? await p.evaluate('window.__be.livePair()') : null
      if (lv.canvas && !pair) console.log(`${at}: note: no two canvas panels with a title bar to carry between, outside edit mode`)
      if (pair) {
        liveRows++
        // TX ARMED AND NOT KEYED ((f) left it on): no handle is drawn, a title bar carries nothing and says why, and the
        // board is unchanged. Then TX off, for every gesture below.
        await p.evaluate('globalThis.__push({ transmitting: false, txEnabled: true })')
        await sleep(400)
        {
          const ah = await p.evaluate(`window.__be.hoverPoint(${JSON.stringify(pair.b)})`)
          if (ah) { await m('mouseMoved', ah, 0); await sleep(200) }
          const armedHandles = (await p.evaluate('window.__be.handles()')).length
          if (armedHandles) red(`${at}: with TX armed and not keyed ${armedHandles} handles are drawn outside edit mode`)
          const a0 = await p.evaluate('window.__be.arrangement()')
          await p.evaluate('window.__be.clearToasts()')
          await m('mouseMoved', pair.from, 0); await m('mousePressed', pair.from, 1)
          await m('mouseMoved', pair.to, 1); await sleep(60); await m('mouseMoved', [pair.to[0] + 2, pair.to[1] + 1], 1); await sleep(60)
          if ((await p.evaluate('window.__be.live()')).dragging || (await p.evaluate('window.__be.ghosts()')).n) red(`${at}: with TX armed and not keyed a title bar carried its panel`)
          await m('mouseReleased', pair.to, 0)
          await sleep(300)
          if ((await p.evaluate('window.__be.arrangement()')) !== a0) red(`${at}: WITH TX ARMED a panel was moved outside edit mode`)
          if (!(await p.evaluate(`[...document.querySelectorAll('.ui-toast')].some((x) => x.textContent.includes('TX is on: panels move when you turn TX off'))`))) red(`${at}: with TX armed a refused carry did not say why`)
          await p.evaluate('window.__be.clearToasts()')
        }
        await p.evaluate('globalThis.__push({ txEnabled: false })')
        await sleep(400)
        const was = await p.evaluate('window.__be.boxes()')
        // The panel under the pointer gets thin handles, all in the canvas.
        const hover = await p.evaluate(`window.__be.hoverPoint(${JSON.stringify(pair.b)})`)
        if (hover) { await m('mouseMoved', hover, 0); await sleep(200) }
        const hs = await p.evaluate('window.__be.handles()')
        if (hover && hs.length === 0) console.log(`${at}: note: "${pair.b}" has no edge that can move outside edit mode`)
        if (process.env.BOARDEDIT_SHOTS) await shoot(p, `live-hover-${name}-${size.w}x${size.h}`)
        for (const h of hs) {
          if (h.region !== 'canvas') red(`${at}: outside edit mode a handle is drawn in the ${h.region}`)
          if (!h.live || h.fixed) red(`${at}: outside edit mode the ${h.id} handle of "${h.of}" is not the thin, movable one`)
          if (Math.min(h.box.w, h.box.h) > 12.5) red(`${at}: outside edit mode the ${h.id} handle of "${h.of}" is ${fmt(h.box)}: it covers more of a panel than the gap and a few pixels`)
          if (h.over) red(`${at}: outside edit mode the ${h.id} handle of "${h.of}" is painted over the strip or the dock`)
        }
        // One of them dragged far both ways: nothing of the transmit chrome moves, before the drop or after it.
        const h0 = hs[0]
        if (h0) {
          for (const dir of [1, -1]) {
            const pt = await p.evaluate(`window.__be.handlePoint(${JSON.stringify(h0.of)}, ${JSON.stringify(h0.id)})`)
            if (!pt) continue
            const far = (k) => inWindow(h0.axis === 'y' ? [pt[0], pt[1] + dir * k] : [pt[0] + dir * k, pt[1]], size)
            await m('mouseMoved', pt, 0); await m('mousePressed', pt, 1)
            for (const k of [40, 400, 3000]) { await m('mouseMoved', far(k), 1); await sleep(40) }
            const held = await p.evaluate('window.__be.boxes()')
            for (const part of ['stop', 'strip', 'dock']) if (!same(was[part], held[part])) red(`${at}: outside edit mode, with a handle of "${h0.of}" held, the ${part} moved`)
            if (!(await p.evaluate('window.__be.stop()')).top) red(`${at}: outside edit mode, with a handle of "${h0.of}" held, Stop TX is covered`)
            // The drag is still the handle's (the pointer passing over the neighbour must not take it away), and where it
            // moved a step the release changes the board.
            const inFlight = await p.evaluate(`(() => { const h = document.querySelector('.board-edit-handle[data-dragging][data-handle-of=${JSON.stringify(h0.of)}]'); return h ? { moved: !!h.style.transform } : null })()`)
            if (!inFlight) red(`${at}: outside edit mode the ${h0.id} handle of "${h0.of}" dragged ${dir > 0 ? 'forwards' : 'backwards'} went in flight: the drag died`)
            const a0 = await p.evaluate('window.__be.arrangement()')
            await m('mouseReleased', far(3000), 0)
            await sleep(350)
            if (inFlight?.moved) {
              if ((await p.evaluate('window.__be.arrangement()')) === a0) red(`${at}: outside edit mode the ${h0.id} handle of "${h0.of}" dragged ${dir > 0 ? 'forwards' : 'backwards'} showed a step and its release changed nothing`)
              else liveResizes++
            }
            const now = await p.evaluate('window.__be.boxes()')
            for (const part of ['stop', 'strip', 'dock', 'row']) if (!same(was[part], now[part])) red(`${at}: outside edit mode, a handle of "${h0.of}" dragged to its limit moved the ${part}: ${fmt(was[part])} → ${fmt(now[part])}`)
            const ov = await p.evaluate('window.__be.overlaps()')
            if (ov.length) red(`${at}: outside edit mode, after a handle of "${h0.of}", cells overlap: ${ov.join(', ')}`)
            await m('mouseMoved', hover ?? pt, 0); await sleep(150)
          }
        }
        // A panel carried by its title bar across Stop TX and the dock, let go on the dock, then dropped on a panel.
        // (The lines the handle's drags left are put away first: on the smallest window a line with Undo lies over a
        // good part of the canvas, and a point under it is the line's, not a panel's.)
        await p.evaluate('window.__be.clearToasts()')
        await sleep(250)
        const pr = (await p.evaluate('window.__be.livePair()')) ?? pair
        const c = await p.evaluate('window.__be.centres()')
        const carry = async (to) => { await m('mouseMoved', to, 1); await sleep(60); await m('mouseMoved', [to[0] + 2, to[1] + 1], 1); await sleep(60) }
        const over = async (what) => {
          const g = await p.evaluate('window.__be.ghosts()')
          const cc = await p.evaluate('window.__be.centres()')
          if (g.outside) red(`${at}: outside edit mode a ghost is drawn outside the canvas with a panel carried over ${what}`)
          if (g.n && g.meets) red(`${at}: outside edit mode the ghost meets the strip or the dock with a panel carried over ${what}`)
          if (!cc.stopTop) red(`${at}: outside edit mode, with a panel carried over ${what}, Stop TX is not topmost at its own centre`)
          if (!cc.dockTop) red(`${at}: outside edit mode, with a panel carried over ${what}, the dock is not topmost at its own place`)
          const now = await p.evaluate('window.__be.boxes()')
          for (const part of ['stop', 'strip', 'dock']) if (!same(was[part], now[part])) red(`${at}: outside edit mode, carrying a panel over ${what} moved the ${part}`)
          return g
        }
        const b0 = await p.evaluate('window.__be.arrangement()')
        // A press and a slip of two pixels is no move.
        await m('mouseMoved', pr.from, 0); await m('mousePressed', pr.from, 1); await m('mouseMoved', [pr.from[0] + 2, pr.from[1] + 1], 1); await sleep(60)
        if ((await p.evaluate('window.__be.live()')).dragging) red(`${at}: outside edit mode a two-pixel slip on a title bar began a move`)
        await m('mouseReleased', [pr.from[0] + 2, pr.from[1] + 1], 0); await sleep(120)
        await m('mouseMoved', pr.from, 0); await m('mousePressed', pr.from, 1)
        await carry(c.stop)
        if (!(await p.evaluate('window.__be.live()')).dragging) red(`${at}: the case is vacuous: outside edit mode the title bar of "${pr.a}" did not carry its panel`)
        if ((await over('Stop TX')).n) red(`${at}: outside edit mode a ghost is shown with the pointer on Stop TX`)
        await carry(c.dock)
        if ((await over('the dock')).n) red(`${at}: outside edit mode a ghost is shown with the pointer on the dock`)
        await m('mouseReleased', c.dock, 0)
        await sleep(300)
        if ((await p.evaluate('window.__be.arrangement()')) !== b0) red(`${at}: outside edit mode a panel let go over the dock changed the board`)
        await m('mouseMoved', pr.from, 0); await m('mousePressed', pr.from, 1)
        await carry(c.stop)
        await carry(pr.to)
        const gp = await over(`the panel "${pr.b}"`)
        if (gp.n !== 1) red(`${at}: outside edit mode ${gp.n} ghosts with "${pr.a}" carried onto "${pr.b}"`)
        if (process.env.BOARDEDIT_SHOTS) await shoot(p, `live-carry-${name}-${size.w}x${size.h}`)
        await m('mouseReleased', pr.to, 0)
        await sleep(500)
        const changed = (await p.evaluate('window.__be.arrangement()')) !== b0
        if (!changed) console.log(`${at}: note: outside edit mode the drop of "${pr.a}" on "${pr.b}" was refused by the engine (no change)`)
        else {
          liveDrops++
          const now = await p.evaluate('window.__be.boxes()')
          for (const part of ['stop', 'strip', 'dock', 'row']) if (!same(was[part], now[part])) red(`${at}: outside edit mode, dropping "${pr.a}" on "${pr.b}" moved the ${part}: ${fmt(was[part])} → ${fmt(now[part])}`)
          if ((await p.evaluate('window.__be.live()')).caps) red(`${at}: a move outside edit mode began edit mode`)
          // Its one line has Undo, and Undo puts the board back.
          if (process.env.BOARDEDIT_SHOTS) await shoot(p, `live-dropped-${name}-${size.w}x${size.h}`)
          const undo = await p.evaluate('window.__be.undoToast()')
          if (!undo) red(`${at}: outside edit mode a move left no line with Undo (lines on screen: ${JSON.stringify(await p.evaluate(`[...document.querySelectorAll('.ui-toast')].map((x) => x.textContent)`))})`)
          else { await p.click(undo); await sleep(450); if ((await p.evaluate('window.__be.arrangement()')) !== b0) red(`${at}: outside edit mode, Undo did not put the board back`) }
        }
        if ((await p.evaluate('window.__be.ghosts()')).n) red(`${at}: outside edit mode a ghost is left after the drop`)
        // On the air: no handle, and a title bar carried moves nothing.
        const b1 = await p.evaluate('window.__be.arrangement()')
        await p.evaluate('globalThis.__push({ transmitting: true, txEnabled: true })')
        await sleep(500)
        if (hover) { await m('mouseMoved', [hover[0] + 3, hover[1] + 3], 0); await sleep(200) }
        const airHandles = (await p.evaluate('window.__be.handles()')).length
        if (airHandles) red(`${at}: on the air ${airHandles} handles are drawn outside edit mode`)
        const pa = (await p.evaluate('window.__be.livePair()')) ?? pr
        await m('mouseMoved', pa.from, 0); await m('mousePressed', pa.from, 1)
        await carry(pa.to)
        const airLive = await p.evaluate('window.__be.live()')
        const airGhosts = (await p.evaluate('window.__be.ghosts()')).n
        if (airLive.dragging || airGhosts) red(`${at}: on the air a title bar carried its panel (${airLive.dragging ? 'the frame says a panel is carried' : ''}${airGhosts ? ' a ghost is drawn' : ''})`)
        await m('mouseReleased', pa.to, 0)
        await sleep(300)
        if ((await p.evaluate('window.__be.arrangement()')) !== b1) red(`${at}: ON THE AIR a panel was moved outside edit mode`)
        const airStop = await p.evaluate('window.__be.stop()')
        if (!airStop.whole || !airStop.top) red(`${at}: on the air, after a refused move, Stop TX is ${!airStop.whole ? 'not whole in the window' : 'covered'}`)
        // Off the air AND disarmed, so the Lock layout check below is its own: armed alone already draws no handle.
        // (BOARDEDIT_PLANT=armed keeps TX armed here, as the flow once did: the check that handles are back must catch it.)
        await p.evaluate(process.env.BOARDEDIT_PLANT === 'armed' ? 'globalThis.__push({ transmitting: false })' : 'globalThis.__push({ transmitting: false, txEnabled: false })')
        await sleep(400)
        if (hover && hs.length) {
          await m('mouseMoved', [hover[0] - 3, hover[1] - 3], 0); await sleep(150)
          if (!(await p.evaluate('window.__be.handles()')).length) red(`${at}: the case is vacuous: off the air, disarmed and unlocked, no handle is drawn before Lock layout`)
          await m('mouseMoved', [hover[0] + 3, hover[1] + 3], 0); await sleep(150)
        }
        // Lock layout: the canvas takes nothing.
        await p.evaluate(`import('/src/components/boardEditSession.ts').then((mod) => (mod.setLayoutLocked(${JSON.stringify(frame)}, true), 1))`)
        await sleep(250)
        if ((await p.evaluate('window.__be.live()')).canvas) red(`${at}: with the layout locked the canvas still takes gestures`)
        if (hover) { await m('mouseMoved', [hover[0] - 3, hover[1] - 3], 0); await sleep(150) }
        if ((await p.evaluate('window.__be.handles()')).length) red(`${at}: with the layout locked a handle is drawn`)
        await p.evaluate(`import('/src/components/boardEditSession.ts').then((mod) => (mod.setLayoutLocked(${JSON.stringify(frame)}, false), 1))`)
        await sleep(150)
        const end = await p.evaluate('window.__be.boxes()')
        for (const part of ['stop', 'strip', 'dock', 'row', 'frame']) if (!same(before[part], end[part])) red(`${at}: after the gestures outside edit mode the ${part} stands elsewhere: ${fmt(before[part])} → ${fmt(end[part])}`)
      }
    }
    console.log(`${at}: ${caps.n} caps; Stop TX ${fmt(inEdit.stop)}; Done ${fmt(done.box)}; Esc asks [${editEsc}], on the air on "${airKey}" [${airEsc}]`)
  } finally {
    await p.close()
  }
}

// THE CONTROLS.
let moveControl = null
let coverControl = null
{
  const p = await openPage('operate', 'ft', FLOOR)
  try {
    if (p.ok) {
      const before = await p.evaluate('window.__be.boxes()')
      await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.board-edit-cap { position: static !important }'; document.head.appendChild(s); return 1 })()`)
      if (await enterEdit(p)) {
        const inEdit = await p.evaluate('window.__be.boxes()')
        moveControl = !same(before.stop, inEdit.stop)
        console.log(`CONTROL — FT at the floor with the caps in the flow of their widgets: Stop TX ${fmt(before.stop)} → ${fmt(inEdit.stop)}${moveControl ? ' (caught)' : ''}`)
      }
    }
  } finally {
    await p.close()
  }
}
{
  const p = await openPage('operate', 'ft', FLOOR)
  try {
    if (p.ok && (await enterEdit(p))) {
      await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.board-edit-cap { position: fixed !important; z-index: 99999 !important } .board-widget, .board-canvas, .board-head, .board-cell { isolation: auto !important; z-index: auto !important; position: static !important; overflow: visible !important }'; document.head.appendChild(s); return 1 })()`)
      await sleep(300)
      const stop = await p.evaluate('window.__be.stop()')
      coverControl = !stop.top
      console.log(`CONTROL — FT at the floor with a cap let out of its widget's box, over the window: Stop TX ${stop.top ? 'still topmost' : 'covered (caught)'}`)
    }
  } finally {
    await p.close()
  }
}

// (q) IN EVERY LANGUAGE THE EDIT BAR AND THE PALETTE FIT. FT at the laptop floor and at the smallest window, in each of
// the nine languages: in edit mode every button of the edit bar is whole inside the bar and the window (a longer word
// may not push Done out of reach), the second row is no taller and Stop TX stands where it stood; and with the palette
// open, its title, its close button and its search box are inside the drawer and no row of it is cut sideways.
// ALSO AT TWO SIZES WHERE ARRANGE IS DRAWN (1600×900, and the tester's 4K at 175 %: both lg, where the row gains the
// Arrange button the two sizes above hide): before edit mode the row is ONE line, is not cut sideways, nothing in it
// stands outside the window, and Arrange is drawn, whole, uncut and topmost. (The one-line check is held only there:
// at the smallest window FT's row in Italian and Russian takes two lines, as it did before boards could be edited.)
const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
let languageRows = 0
// A run of its own (`--desktop boardeditlangs` sets BOARDEDIT_LANGS=all with no screens): the screens' rows alone take
// most of a CI shard's time for one probe, and eighteen more pages put the whole past it.
const LANGS = process.env.BOARDEDIT_LANGS
const ARRANGE_SIZES = [screenAt(1600, 900, 100), UHD_175]
const LANG_SIZES = [FLOOR, BELOW_FLOOR, ...ARRANGE_SIZES]
let arrangeRows = 0
if (LANGS) {
  for (const loc of LOCALES.filter((l) => LANGS === 'all' || LANGS.split(',').includes(l))) for (const size of LANG_SIZES) {
    const at = `FT ${size.name} [${loc}]`
    const p = await openPage('operate', 'ft', size, null, loc)
    try {
      if (!p.ok) { never++; console.log(`NEVER DREW ${at}`); continue }
      if (ARRANGE_SIZES.includes(size)) {
        // One line: no visible child of the row stands wholly below another (the top of one at or under the other's foot).
        const row = await p.evaluate(`(() => { const r = document.querySelector('.shell-row'); if (!r) return null; const kids = [...r.children].filter((k) => { const b = k.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(k).display !== 'none' }).map((k) => ({ k, b: k.getBoundingClientRect() })); const below = kids.some((a) => kids.some((c) => c.b.top >= a.b.bottom - 1)); const out = kids.filter(({ b }) => b.left < -0.5 || b.right > innerWidth + 0.5).map(({ k }) => k.className); const a = r.querySelector('.board-arrange-btn'); const ab = a && getComputedStyle(a).display !== 'none' ? a.getBoundingClientRect() : null; const t = ab ? document.elementFromPoint(ab.left + ab.width / 2, ab.top + ab.height / 2) : null; return { below, sideways: r.scrollWidth > r.clientWidth + 1, out, arrange: ab && ab.width > 0 ? { whole: ab.left >= -0.5 && ab.right <= innerWidth + 0.5, cut: a.scrollWidth > a.clientWidth + 1, top: t === a || a.contains(t) } : null } })()`)
        if (!row) red(`${at}: no shell row`)
        else {
          if (row.below) red(`${at}: the shell row takes more than one line`)
          if (row.sideways) red(`${at}: the shell row is cut sideways`)
          if (row.out.length) red(`${at}: in the shell row ${row.out.join(', ')} stands outside the window`)
          if (!row.arrange) red(`${at}: the case is vacuous: Arrange is not drawn at a size where it is offered`)
          else if (!row.arrange.whole || row.arrange.cut || !row.arrange.top) red(`${at}: Arrange is ${!row.arrange.whole ? 'not whole in the window' : row.arrange.cut ? 'cut short' : 'covered'}`)
          else arrangeRows++
        }
      }
      const before = await p.evaluate('window.__be.boxes()')
      const began = await p.evaluate(`import('/src/components/boardEditSession.ts').then((m) => m.enterBoardEdit('ft'))`)
      await sleep(600)
      if (!began || !(await p.evaluate('window.__be.editing()'))) { red(`${at}: edit mode did not begin`); continue }
      const inEdit = await p.evaluate('window.__be.boxes()')
      if (!same(before.stop, inEdit.stop) || !same(before.row, inEdit.row)) red(`${at}: in edit mode Stop TX ${fmt(before.stop)} → ${fmt(inEdit.stop)}, the row ${fmt(before.row)} → ${fmt(inEdit.row)}`)
      const bar = await p.evaluate(`(() => { const b = document.querySelector('.shell-row .shell-edit'); if (!b) return null; const q = b.getBoundingClientRect(); return [...b.querySelectorAll('button')].map((x) => { const r = x.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { words: (x.textContent || x.getAttribute('aria-label') || '').trim(), whole: r.width > 0 && r.left >= q.left - 0.5 && r.right <= q.right + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5, cut: x.scrollWidth > x.clientWidth + 1, top: top === x || x.contains(top) } }) })()`)
      if (!bar || bar.length < 4) { red(`${at}: the edit bar has ${bar ? bar.length : 'no'} buttons`); continue }
      for (const b of bar) if (!b.whole || b.cut || !b.top) red(`${at}: the edit bar's "${b.words}" is ${!b.whole ? 'not whole inside the bar' : b.cut ? 'cut short' : 'covered'}`)
      const add = await p.evaluate('window.__be.add()')
      if (add.box) await p.click(add.box)
      await sleep(400)
      const drawer = await p.evaluate(`(() => { const d = document.querySelector('.board-palette'); if (!d) return null; const q = d.getBoundingClientRect(); const inside = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= q.left - 0.5 && r.right <= q.right + 0.5 }; const rows = [...d.querySelectorAll('[role="option"]')]; return { title: inside(d.querySelector('.be-palette-title')), close: inside(d.querySelector('.be-palette-head button')), search: inside(d.querySelector('input[type="search"]')), rows: rows.length, cut: rows.filter((r) => r.scrollWidth > r.clientWidth + 1 || !inside(r)).map((r) => r.dataset.widget + ' (' + r.scrollWidth + ' in ' + r.clientWidth + ' px: ' + [...r.children].filter((k) => k.scrollWidth > k.clientWidth + 1 || k.getBoundingClientRect().right > r.getBoundingClientRect().right + 0.5).map((k) => k.className + ' “' + (k.textContent || '').trim().slice(0, 40) + '”').join('; ') + ')'), sideways: d.scrollWidth > d.clientWidth + 1 } })()`)
      if (!drawer) { red(`${at}: ＋ Add panel opened no palette`); continue }
      if (!drawer.title || !drawer.close || !drawer.search) red(`${at}: the palette's ${!drawer.title ? 'title' : !drawer.close ? 'close button' : 'search box'} is not inside the drawer`)
      if (drawer.rows < 10) red(`${at}: the palette lists ${drawer.rows} panels`)
      if (drawer.cut.length || drawer.sideways) red(`${at}: the palette is cut sideways (${drawer.cut.length} rows: ${drawer.cut.slice(0, 5).join(', ')}${drawer.sideways ? '; the drawer scrolls sideways' : ''})`)
      languageRows++
    } finally {
      await p.close()
    }
  }
  console.log(`languages: the edit bar and the palette read in ${languageRows} of ${LOCALES.length * LANG_SIZES.length} language-and-size rows; the row one line with Arrange whole in ${arrangeRows} of ${LOCALES.length * ARRANGE_SIZES.length}`)
  if (LANGS === 'all' && (languageRows < LOCALES.length * LANG_SIZES.length || arrangeRows < LOCALES.length * ARRANGE_SIZES.length)) { reds.push('the case is vacuous or short: not every language was read at every size'); console.log('RED ' + reds.at(-1)) }
}

await browser.stop?.()
await server.close()
await rm(cacheDir, { recursive: true, force: true })
await rm(STUB_API, { force: true })

console.log(`handles: ${handlesDragged} drags to a limit, ${handleMoves} of them changed the board`)
if (rows > 0 && handleMoves === 0) { reds.push('the case is vacuous: no handle was dragged anywhere'); console.log('RED ' + reds.at(-1)) }
console.log(`outside edit mode: gestures read on ${liveRows} rows, ${liveResizes} handle drags and ${liveDrops} drops changed the board (each undone by its line); VFO B's gap closed on ${holeRows} rows`)
if (rows > 0 && liveRows > 0 && liveResizes === 0) { reds.push('the case is vacuous: no handle dragged outside edit mode changed the board anywhere'); console.log('RED ' + reds.at(-1)) }
if (rows > 0 && (liveRows === 0 || liveDrops === 0)) { reds.push('the case is vacuous: no panel was carried and dropped outside edit mode anywhere'); console.log('RED ' + reds.at(-1)) }
console.log(`drags: a panel carried across the strip and the dock on ${carried} rows, ${drops} drops changed the board`)
if (rows > 0 && (carried === 0 || drops === 0)) { reds.push('the case is vacuous: no panel was carried and dropped anywhere'); console.log('RED ' + reds.at(-1)) }
console.log(`parked: a panel carried onto a strip or dock parked over the canvas on ${parkedRows} rows; Enter in the dock asked the radio for something on ${enterAsks} controls (${enterTx} of them on the transmit path)`)
console.log(`palette: the panels' ✕ read with the drawer open on ${xRows} rows, ${xChecked} of them`)
if (rows > 0 && xChecked === 0) { reds.push('the case is vacuous: no panel ✕ was read with the palette open'); console.log('RED ' + reds.at(-1)) }
const ALL = !process.env.BOARDEDIT_VIEWS
console.log(`scrolled: Stop TX read in edit mode at four scroll positions on ${scrolledRows} rows`)
if (ALL && RUN_SIZES.includes(BELOW_FLOOR) && rows > 0 && scrolledRows === 0) { reds.push('the case is vacuous: no frame scrolled at the smallest window'); console.log('RED ' + reds.at(-1)) }
if (ALL && RUN_SIZES.includes(BELOW_FLOOR) && rows > 0 && parkedRows === 0) { reds.push('the case is vacuous: no strip or dock was found parked over the canvas at the smallest window'); console.log('RED ' + reds.at(-1)) }
if (ALL && rows > 0 && enterTx === 0) { reds.push('the case is vacuous: with TX enabled, Enter in no dock asked the radio to send or key anything'); console.log('RED ' + reds.at(-1)) }
if (ALL && rows > 0 && enterAsks === 0) { reds.push('the case is vacuous: Enter in a dock asked the radio for nothing on any screen'); console.log('RED ' + reds.at(-1)) }
console.log(`\n${rows} rows (${VIEWS.length} screens × ${RUN_SIZES.length} sizes), ${Math.round((Date.now() - t0) / 1000)} s`)
if (never) { console.log(`boardedit: ${never} screens never drew`); process.exit(2) }
if (gearRows < rows) console.log(`note: the ⚙ menu was opened on ${gearRows} of ${rows} rows`)
if (rows > 0 && gearRows === 0) { reds.push('the case is vacuous: no ⚙ menu was opened on any screen'); console.log('RED ' + reds.at(-1)) }
if (spillRows) console.log(`spill check (s): its planted control held both ways on ${spillCaught} of ${spillRows} rows; VFO B squeezed a panel itself on ${spillSqueezed}`)
if (spillCaught < spillRows) console.log(`CONTROL FAILED: on ${spillRows - spillCaught} of ${spillRows} rows the squeeze planted above the floors did not tell panes held as shipped from panes held at their content height: the spill check cannot fail there`)
if (spillNoSqueeze.length) console.log(`CONTROL FAILED: VFO B squeezed no panel on ${spillNoSqueeze.join(', ')}, where it must`)
const spillNever = VIEWS.some(([n]) => n === 'Phone' || n === 'CW') && spillRows === 0
if (spillNever) console.log('CONTROL FAILED: the spill check (s) ran on no row: VFO B never came back on Phone or CW')
if (!talkKeyControl) console.log('CONTROL FAILED: the talk-key comparison either counts a background read or misses a call the key made')
if (moveControl !== true) console.log('CONTROL FAILED: caps in the flow of their widgets did not move Stop TX: the no-move check cannot fail')
if (coverControl !== true) console.log('CONTROL FAILED: a cap let out over the window did not cover Stop TX: the topmost check cannot fail')
if (reds.length || moveControl !== true || coverControl !== true || !talkKeyControl || spillCaught < spillRows || spillNoSqueeze.length || spillNever) { console.log(`boardedit: RED — ${reds.length} reds`); process.exit(1) }
console.log('boardedit: PASS — entering and leaving edit mode moves no box of the strip, the dock or the row; Stop TX whole and topmost in edit mode, off the air and on it; every cap inside its widget; Done always reachable; Esc on a cap asks for what it asks for outside edit mode, and Phone’s talk key too; the palette inside the canvas, adding from it and closing it with Esc (which still halts); every divider dragged to both limits; a panel carried across the strip and the dock; no keyboard edit in the canvas moves the strip or the dock; nothing offered or applied on the air')
process.exit(0)
