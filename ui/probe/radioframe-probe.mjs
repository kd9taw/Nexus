// Phone and CW in their board frames, in real Chrome: `scripts/browser-probe --desktop radioframe`.
//
// The two screens stand in a board frame (features/boards/BoardFrame): the head, the transmit strip (Stop TX), the
// canvas, the dock (Phone: the PTT row, the voice keyer, the log line; CW: the keys, the send row, the log line). Where
// the frame is short it scrolls; the strip parks at its top or above the dock, and the dock folds into the flow with its
// keep row (PTT, or the send row) parked at the foot. jsdom lays nothing out, so this probe opens the REAL app
// (index.html, App) with src/api.ts swapped for the waterfalls probe's stub, at the small windows the digishell probe held
// these two screens at, the safety screens (probe/sizes.mjs SAFETY_CORE) and the ultra-wide, and asserts:
//   (a) AT SEVEN SCROLL POSITIONS (the top, every sixth of the way, the end): Stop TX is whole in the window and the
//       topmost thing at its centre, and so is the keep row's key (Phone's
//       PTT, CW's Send);
//   (b) REACH: every control of the strip and the dock (button, input, select, role=button) can be brought whole into
//       the window and be the topmost thing at its centre: scrolled through the frame's whole range 6 px at a time, or,
//       for a control inside a scroller of its own (the log form in the dock's body), scrolled to as a focus scrolls to
//       it (`scrollIntoView` nearest, every scroller it stands in);
//   (d) THE TAB WALK: real Tab from the frame's first control, 120 stops: no focused control in the frame has the centre of
//       what can be seen of it (its box cut by the scrollers it stands in) under the parked strip or the dock's parked keep
//       row, nor nothing of it to be seen (the frame's scroll padding keeps a focus clear of them);
//   (c) PHONE'S VOICE KEYER FOLDS WITHOUT MOVING ANYTHING, at the windows above and at every other entry of the screen
//       matrix (probe/sizes.mjs MATRIX, where Stop TX and PTT are also held whole and topmost as the screen opens): folding it and opening it again leaves PTT, Lock and Stop TX
//       where they were (to 0.5 px) and the dock one height, and the fold did something (the keyer's state flipped and
//       its box changed: in the dock's row its width, the log line taking the room; stacked or folded, its height). The
//       spec's "PTT, Lock and Stop TX measured identical folded and unfolded".
//
//   (e) NEITHER THE DASHBOARD OPENING BESIDE THE FRAME NOR THE LARGE TX METERS PANE MOVES STOP TX (the operator's
//       ruling: the side column only narrows the cockpit): at every entry of the screen matrix, the ultra-wides and
//       three windows between, both screens, through five states (as opened, the column open, the pane ticked on too,
//       the column closed, the pane off) Stop TX and the keep row's key stay where they were, whole and topmost; the
//       head is the same widgets in the same order and no head control is cut by its cell.
//
//   (f) PHONE'S VOICE KEYER KEEPS ITS LABELS IN THE DOCK'S ROW: with the seven messages a new station has (CQ, My Call,
//       Report, QRZ?, 73, Again, AGN: settings.rs `default_voice_messages`), at Full HD every slot's label is whole, none
//       cut to an ellipsis; at the floor screen, where seven slots share the keyer, CQ and 73 are whole and no slot's
//       Play is narrower than it was before the keyer's ■ Stop met the 36 px floor (60 px; the longer labels were cut
//       there before too, and the operator kept that: 2026-11-28). Giving ■ Stop a column of its own beside the slots
//       cut every label at 1366×768 (CQ and 73 to "C." and "7."); the dock's row grew instead (operator, 2026-11-28).
//       The same during a contest: the exchange in the dock's keys narrowed the keyer and cut them all at 1366×768.
//
//   (g) PHONE'S VOICE KEYER'S NOTES LEAVE EVERY SLOT IN REACH: with the contest exchange hint and the Flex DAX note both
//       showing (raised the real way: a running contest in the snapshot; a Flex over SmartSDR CAT and a message taken),
//       at the floor screen and Full HD (and first with no note), every slot's Play is whole in its cell and the window
//       and the topmost thing at its centre, and a real click there sends that slot and never records, imports or
//       deletes; two real clicks at a slot's ⋯ handle (a toggle) neither record, import nor delete (the tools open
//       beside it, never under it); Tab from a Play reaches the next slot's ⋯ closed, Enter opens its tools and Tab
//       goes into them, Esc closes them onto Play, and Enter then Tab on to Play or Shift+Tab back closes them, a click
//       at that Play then playing it; the
//       keyer's ■ Stop is 36 px, whole and topmost; Got it is reachable; ■ Stop ends the notes' line; a note cut to an
//       ellipsis carries its text as a title, and the contest hint's exchange (first in it) is never what is cut; and PTT, Lock, Stop TX and the dock measure
//       the same with the notes taken out. Stacked over the keys, a note pushed every slot above the cell's top edge,
//       out of reach; and a slot's tools, opened whenever the slot was pointed at, covered its whole Play.
//
//   (j) A SLIDE ACROSS THE KEYER OPENS NOTHING: from each slot's ⋯ handle the pointer slides left to every slot's Play to
//       its left and clicks there, at the floor screen and Full HD, in five states of the dock's row; every click plays
//       the slot aimed at and none records, imports or deletes. Opened on hover, a slot's tools reached over the next
//       Play, so a slide and click cleared My Call or imported.
//
//   (k) A SLOT'S OPEN TOOLS COVER NO PLAY: each slot's tools, opened by a real click on its ⋯ (a box above the slot) or
//       standing beside Play (stacked or folded), cover no slot's Play, no PTT, Lock, Stop TX, ■ Stop or ESM switch and
//       not the keyer's line, no control of the parked strip or keep row (Split, its steps, every one), nor the open log
//       form or any control of the log's cell, and each tool is whole and topmost; a recording slot's ■ Stop & save
//       covers no Play and no ⋯. At the floor screen, Full HD and 1280×720 in five row states, and at 514×342, 400×457,
//       731×411 and 910×512. Stacked or folded with a contest running, a real click at CQ's ● records CQ and writes no
//       Split and no PTT: the frame's scroll padding counts the strip at both edges, a 188 px frame at 514×342 left a
//       slot's reveal 5 px, CQ brought into view stood under the strip parked at the top, and the click at ● toggled
//       Split (a CAT write). During a contest (the log form pinned open over the dock's top edge) at the floor screen,
//       Full HD and 1280×720, real mouse moves from each slot's ⋯ to each tool keep the tools open all the way. Above
//       the last slots the box stood over the form (AGN's over QRZ Clear); it opens left of the form there, joined to
//       ⋯ by a bridge through the gap under the form's foot.
//
//   (l) A HEAD CONTROL REVEALED WITHOUT TAB STANDS CLEAR OF THE STRIP: every head control, brought into view by a native
//       focus() and by the contract's reveal from the frame's top and end, has its centre under neither the strip nor the
//       keep row (Phone and CW, plain and in a contest, at 514×342, 400×457, 731×411, 910×512 and 780×438 at 175 %).
//       Every page is clean: the frame re-centres a head control after any focus but a window regain.
//
//   (l) ON THE AIR, THE BAND ACTIVITY TICK MOVES NOTHING (part `stage`, the screen it runs): at the floor screen and
//       Full HD, a transmission pushed in the snapshot, the ⊞ Panels Band Activity entry unticked with a real click
//       leaves Stop TX where it was (to 0.5 px), whole and topmost. The tick is the window's record's, and what it
//       changes (the markers lane and line on the VFOs' band displays) stands in the head, right above the strip:
//       it is refused on the air (components/radioScreen `headOfTick`). Unrefused it moved Stop TX 16 px at
//       1366 and 34 px at 1920.
//
//   (h) A CONTEST NEVER TAKES PTT OR LOCK: during a contest (running, the keyer's DAX note up, paused), at the floor
//       screen, Full HD and the small windows, the frame's keys cell holds no exchange; PTT and Lock are whole and
//       topmost at the frame's top and end, a real press on PTT keys and its release unkeys, a real click on Lock ticks
//       it, and where the dock is one row PTT, Lock and Stop TX measure as before the contest (stacked or folded, the
//       row is the frame's width and shared: PTT keeps its height and its floor width). The exchange stood first in the
//       keys cell and pushed Lock out of it (PTT cut at its right end); the keyer's contest hint says it now.
//
//   (i) ENTER SENDS MESSAGE'S PLATE IS THERE TO SEE AND TO SWITCH OFF: with ESM on and a contest running, at the floor
//       screen, Full HD and the small windows, the plate's switch reads on, is whole and topmost at some scroll
//       position of the frame, and a real click on it saves Phone's ESM off. In the keys cell it got no room at all,
//       so the operator could neither see that Enter plays a message (which keys the rig) nor switch it off there.
//
//   (m) THE TX STRIP'S NEEDLE METERS STAY IN THE STRIP (part `stage`, the screen it runs; #613): with the needle meter
//       style, in the Strip and the Console arrangements, at the floor screen, 1440×900, 1536×864, 1600×900, 1680×1050,
//       Full HD, 2560×1440 and the ultra-wide, with Split on (Phone's strip then carries Split, XIT and the readout of
//       what goes out): nothing in the meters cell, nor the large meters pane's toggle after it, ends past the strip's
//       right edge or the window's, nor past the cell's own; each face's reading stands whole inside its face (a face
//       narrower than its reading draws a dial of nothing and cuts the number); every control in the cell (COMP's
//       level, PROC, the bandwidth step) is the topmost thing at its centre; and Stop TX, Tune and the keep row's key (PTT, CW's Send) are whole and topmost. The
//       faces' column was the window's share as a fixed track: it ran 214-377 px past Phone's strip at every one of
//       those windows, COMP's level bar off the window.
//       Through the TX cycle (TX off, receiving, transmitting, pushed as the station sends them) the TX-state caption, the
//       meters cell and the faces keep one width; and at the floor screen every one of the caption's over words in the
//       nine catalogues, drawn at its own width, fits the caption's floor.
//
//   (n) PHONE FITS ITS WINDOW AT THE FLOOR SCREEN AND AT FULL HD (the scroll part, unscaled, as opened): the frame does
//       not scroll, and every pane of the canvas is whole above the dock, the topmost thing just over its foot. The
//       head's fill row was what the frame had left over CW's canvas, not Phone's: the frame scrolled 42 px at
//       1920×1080 and 22 px at 1366×768, and the parked dock covered the foot of Contact, Spots and Recent contacts.
//       WITH BANDS ADDED in My bands (one, 70 cm, and every band there is), Phone and CW at the floor screen, each held to
//       its own page with none added: the band grid is its stock height and scrolls inside itself, the frame scrolls no
//       more, no further pane foot sits under the dock, no band's number runs past its cell, and the band the radio is
//       on is scrolled into the grid's view (1.25 cm, out of view as opened on 20 m: that is the row's control, and the
//       cell count is the control that the bands reached the grid). Each added band grew the head a row a band line:
//       16 px of frame scroll at the floor with 70 cm, 80 px with every band, the dock over four panes' feet.
//       And with every band at TEXT SIZE LARGER, held to the stock page at Larger: the grid draws no horizontal scrollbar
//       (overflow-y: auto computes overflow-x to auto, and the faces a pixel past the last column drew one a quarter of
//       the grid's height, 46 of 61 px left), and no face runs past its cell (every four-character face ran 2.6 px past
//       each edge there, 1.25cm 5.5 px).
//
//   (o) VFO B'S PANEL CUTS NONE OF ITS WORDS (part `matrix`): at the floor screen, Phone and CW, in the nine languages,
//       the note in its tag row and the reason it has no frequency stand whole in their rows and the panel, in every
//       state it has, and the panel keeps one height. The note's end is "VFO A", and five languages lost it.
//
//   (p) THE KEYER'S SLOTS SHOW THEIR STATE IN THE DOCK'S ROW (part `matrix`): at the floor screen and Full HD, dark and
//       light, and at the floor at Text size Larger, with F1 filled, the rest empty and F3 set recording by a real click, the three differ from each other in
//       SHAPE and not only in colour (the edge drawn round the slot, and the mark shown in it), every slot of one state
//       is drawn alike, the mark stands whole inside its Play and over no word of it, and the edge has 3:1 contrast with
//       the dock; the recording slot's words are not dimmed, though its key is off. PTT, Lock, Stop TX, Tune and the dock
//       measure the same before, during and after the recording. Real clicks and a held Enter on the slot that records
//       neither end it nor start another; ■ Stop & save ends it, and the Enter still held then works no slot's key. The
//       row had dropped the slot's border and its state word, so a filled slot and an empty one were drawn alike.
//
// THE CONTROLS, run every time; if one is not caught its check cannot fail, and the probe says so:
//   · the dock made a column of its parts' own heights, the keyer under the PTT row, must make a fold move PTT (c);
//   · the window's width class taken a step down (what the frame's own width did before) must move Stop TX (e);
//   · the on-air refusal of Band activity's tick taken away (`__rfNoAirRefusal`, read by a seam this probe plants in
//     components/radioScreen) must let the Band Activity tick move Stop TX at both windows (l);
//   · CW at 514×342 with the strip not parked (`position: static`) must lose Stop TX somewhere in the scroll (a);
//   · CW at 514×342 with a box planted over the whole dock must leave Send covered and dock controls unreachable (a, b);
//   · CW at 514×342 with the frame's scroll padding taken away AND the strip's Tab reveal cut off (a focusin stopped
//     before it reaches the frame) must leave a Tab stop under a parked surface (d). The padding alone no longer does:
//     the strip's reveal (CockpitTxStrip `centreIfBehind`) centres a Tab stop behind the strip or the keep row by itself,
//     so the padding is a second guard, and taking one of the two away hides nothing (measured: no Tab stop's centre
//     under a parked surface, 76 stops). That case is still run and printed, and fails nothing;
//   · Phone at the floor screen with the slots squeezed into half the keyer's width must cut CQ or 73 and narrow a Play (f);
//   · Phone at the floor screen with the keyer's notes and slots stacked in one column again must leave a slot, ■ Stop or
//     Got it out of reach (g); and with a slot's tools opened over Play whenever the slot is pointed at, a click at
//     Play's centre must miss it (g);
//   · Phone at the floor screen with an exchange-sized box first in the keys cell must lose Lock (h);
//   · Phone at the floor screen with the ESM plate given no room must red (i);
//   · Phone at the floor screen with the slot's tools opened on hover again must miss a slide's Play (j);
//   · Phone at the floor screen with the open tools in the slot's row again must cover a Play (k);
//   · Phone at the floor screen during a contest with the bridge from the box to ⋯ taken away must close the tools on
//     the way from ⋯ to a tool (k); and at 514×342 with
//     a folded slot's reveal counting the strip at the foot again (no scroll margin), CQ's tools must cover a strip
//     control, be buried, and a click at ● must not record (k);
//   · at 1600×900 the faces' column a fixed window-sized track again (and the cell's equal share, no column floor) must
//     run the meters past the strip (m); at the floor screen the cell's equal share alone must cut a face's reading
//     (m); and at 1600×900 the TX-state caption at its words' own widths must move the meters cell through an over (m);
//   · Phone at 514×342 with the frame's re-centre after a head control's focus switched off must leave head controls
//     under the strip (l); and at 400×457 with that and the frame's foot padding not counting the strip, too (l).
//   · Phone at the floor screen with the slots' edge and mark taken away again must draw the states alike (p);
//   · Phone at Full HD with its head's fill row at the shared 19.2em again must scroll the frame and put the dock over
//     the foot of the bottom row (n).
//
// exit: 0 every check held · 1 a red, or a control that could not fail · 2 a screen never drew
import { createServer } from 'vite'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chrome } from '../../remote/test/browser-runtime.mjs'
import { FHD, FLOOR, FLOOR_150, MATRIX, SAFETY_CORE, UWQHD, UW1600, UW5K, metrics, offMatrix } from './sizes.mjs'

const UI = join(dirname(fileURLToPath(import.meta.url)), '..')
const REAL_API = join(UI, 'src', 'api.ts')
const STUB_API = join(UI, 'probe', '__radioframe-api.ts')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** [window, the app's own scale (null: its fit)]: digishell's small windows for these two screens, the safety screens, the ultra-wide. */
const SIZES = [
  [offMatrix(514, 342), '100'], [offMatrix(400, 457), '100'], [offMatrix(731, 411), '100'], [FLOOR_150, '100'], [offMatrix(1200, 750), null],
  ...[...SAFETY_CORE, UWQHD].map((s) => [s, '100']),
]
const ALL_VIEWS = [['Phone', 'phone', '.ph-ptt'], ['CW', 'cw', '.cw-send-btn']]
/** RADIOFRAME_VIEWS=Phone and RADIOFRAME_SIZES=0,5 (indices into SIZES) narrow a run; the controls always run.
 *  THE PROBE IS REGISTERED AS FOUR (scripts/browser-probe), each inside one CI shard's time for a probe (whole, it took
 *  1061-1409 s): RADIOFRAME_PART=scroll (`radioframe`) is checks (a), (b), (d) and (c) at SIZES, then (f), (l) and the
 *  scroll and Tab controls; =matrix (`radioframematrix`) is (c) at the rest of the screen matrix; =stage with
 *  RADIOFRAME_VIEWS=Phone or CW (`radioframestage`, `radioframestagecw`) is (e) on that screen, and the Phone stage part
 *  also runs the voice keyer's checks (g), (h), (i), (j) and (k), which are Phone's alone. Each part runs the controls of
 *  the checks it runs, and says "skipped in this part" for the controls of the checks it does not. Run with no variable
 *  set it is all of it, as before. */
const PART = process.env.RADIOFRAME_PART ?? null
const runs = (part) => PART == null || PART === part
const VIEWS = process.env.RADIOFRAME_VIEWS ? ALL_VIEWS.filter(([n]) => process.env.RADIOFRAME_VIEWS.split(',').includes(n)) : ALL_VIEWS
/** The voice keyer's checks (g) to (k) and their controls: the whole probe, or the Phone stage part. (Not `KEYER`: the
 *  keyer's checks have a selector of that name.) */
const KEYER_CHECKS = PART == null || (PART === 'stage' && VIEWS.some(([n]) => n === 'Phone'))
const RUN_SIZES = process.env.RADIOFRAME_SIZES ? process.env.RADIOFRAME_SIZES.split(',').map((i) => SIZES[Number(i)]) : SIZES

const realSrc = await readFile(REAL_API, 'utf8')
let stubSrc = (await readFile(join(UI, 'probe', 'waterfalls-api.ts'), 'utf8')).replace(
  'export function subscribeSnapshot(_fn: unknown): () => void { return () => {} }',
  `const __subs: any[] = []
;(globalThis as any).__push = (radio: any, top: any) => { snapshot.radio = { ...snapshot.radio, ...(radio || {}) }; Object.assign(snapshot, top || {}); const s = { ...snapshot, radio: { ...snapshot.radio } }; __subs.forEach((f) => f(s)); return __subs.length }
export function subscribeSnapshot(fn: any): () => void { __subs.push(fn); return () => { const i = __subs.indexOf(fn); if (i >= 0) __subs.splice(i, 1) } }`,
)
if (!stubSrc.includes('__push')) throw new Error('radioframe: the stub seam did not apply; probe/waterfalls-api.ts changed shape')
// The voice keyer reads its recordings on mount (a list); the generated `{}` answer would crash it.
// Check (f) plants its messages in localStorage (`probe.voiceMessages`); every other page has none.
// Check (g) makes the active radio a Flex over SmartSDR CAT (`probe.settingsPatch` over the fixture), which raises the
// keyer's DAX note once a message is taken, and logs every message the keyer sends (`__played`).
stubSrc = stubSrc.replace('export async function getSettings(): Promise<any> { return settingsFixture }',
  "export async function getSettings(): Promise<any> { return { ...settingsFixture, ...JSON.parse(localStorage.getItem('probe.settingsPatch') || '{}') } }")
if (!stubSrc.includes('probe.settingsPatch')) throw new Error('radioframe: the settings seam did not apply; probe/waterfalls-api.ts changed shape')
stubSrc += "\nexport async function playVoiceMessage(slot: number): Promise<any> { ((globalThis as any).__played ??= []).push(slot); return {} }\nexport async function startVoiceRecording(slot: number): Promise<any> { ((globalThis as any).__recorded ??= []).push(slot); return {} }\n"
// Esc stops: the keyer's stop and App's halt answer the snapshot they change (the generated `{}` is no snapshot, and the
// screen it was put on fell over).
stubSrc += '\nexport async function stopVoice(): Promise<any> { return snapshot }\nexport async function haltTx(): Promise<any> { return snapshot }\nexport async function stopVoiceRecording(): Promise<any> { return JSON.parse(localStorage.getItem(\"probe.voiceMessages\") || \"[]\") }\nexport async function setContestEsm(cockpit: string, on: boolean): Promise<any> { ((globalThis as any).__esm ??= []).push([cockpit, on]) }\nexport async function setPtt(on: boolean): Promise<any> { ((globalThis as any).__ptt ??= []).push(on); return snapshot }\nexport async function setSplit(txMhz: number | null): Promise<any> { ((globalThis as any).__split ??= []).push(txMhz); return snapshot }\n'
stubSrc += "\nexport async function getVoiceMessages(): Promise<any> { try { return JSON.parse(localStorage.getItem('probe.voiceMessages') || '[]') } catch { return [] } }\nexport async function resolveEntity(): Promise<any> { return 'United States' }\nexport async function qrzLookup(): Promise<any> { return null }\n"
const names = [...realSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1])
const own = new Set([...stubSrc.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]))
const stubCode = stubSrc + `\nexport * from ${JSON.stringify(REAL_API)}\n` + names.filter((n) => !own.has(n)).map((n) => `export async function ${n}(..._a: unknown[]): Promise<any> { return {} }`).join('\n')
const swap = {
  name: 'radioframe-probe-api',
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
  // Check (l)'s control: the on-air refusal of Band activity's tick, switched off where the page sets `__rfNoAirRefusal`.
  // The line not found leaves the refusal in place, and the control then catches nothing and says so.
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/src/components/radioScreen.tsx')) return null
    return code.replace("if ('tick' in flip && drawsInHead(flip.tick)) return true", "if (!(globalThis as any).__rfNoAirRefusal && 'tick' in flip && drawsInHead(flip.tick)) return true")
  },
}
await writeFile(STUB_API, '// generated by probe/radioframe-probe.mjs; deleted on exit\n')
const cacheDir = await mkdtemp(join(tmpdir(), 'nexus-radioframe-'))
const server = await createServer({ root: UI, configFile: join(UI, 'vite.config.ts'), cacheDir, logLevel: 'warn', plugins: [swap], server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chrome()

/** In the page: helpers on `window.__rf` for the frame of `route`. */
const HELPERS = (route, keySel) => `(() => {
  const fr = () => document.querySelector('main.board-frame[data-frame="${route}"]')
  // Whole in the window and the topmost thing at its centre.
  const seen = (el) => {
    if (!el) return { whole: false, top: false }
    const r = el.getBoundingClientRect()
    const whole = r.width > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5
    if (!whole) return { whole, top: false }
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const top = !!t && (t === el || el.contains(t))
    return { whole, top }
  }
  const stop = () => fr()?.querySelector(':scope > .cockpit-txstrip .op-btn.stop')
  const key = () => fr()?.querySelector(${JSON.stringify(keySel)})
  const controls = () => [...fr().querySelectorAll(':scope > .cockpit-txstrip, :scope > .cockpit-txdock')].flatMap((p) => [...p.querySelectorAll('button, input, select, textarea, [role="button"]')])
    .filter((el) => el.getBoundingClientRect().width > 0 && !el.closest('[hidden]'))
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.getAttribute('placeholder') || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40)
  window.__rf = {
    ready: () => !!(fr() && stop() && key()),
    range: () => fr().scrollHeight - fr().clientHeight,
    to: (y) => { fr().scrollTop = y; return fr().scrollTop },
    at: () => ({ stop: seen(stop()), key: seen(key()) }),
    reach: () => controls().map((el) => ({ label: label(el), ok: (() => { const s = seen(el); return s.whole && s.top })() })),
    // A control in a scroller of its own, brought into view as a focus would bring it, then the frame put back.
    reachInner: (i) => { const el = controls()[i]; const y = fr().scrollTop; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const s = seen(el); fr().scrollTop = y; return s.whole && s.top },
    count: () => controls().length,
    // The focused control, when it is in the frame and not in a parked surface: whether its centre is under one.
    focusHidden: () => {
      const el = document.activeElement
      if (!el || !fr().contains(el) || el === fr()) return null
      const parked = [fr().querySelector(':scope > .cockpit-txstrip'), fr().querySelector(':scope > .cockpit-txdock .cockpit-txdock-keep')].filter(Boolean)
      if (parked.some((p) => p.contains(el))) return null
      // What can be seen of it: its box clipped by every scroller it stands in, up to the frame (a field in the log
      // form's own scroller is cut at that scroller's edge, and only the part left can be under anything).
      const r0 = el.getBoundingClientRect()
      if (r0.width === 0 || r0.height === 0) return null
      const r = { left: r0.left, top: r0.top, right: r0.right, bottom: r0.bottom }
      for (let a = el.parentElement; a && a !== fr(); a = a.parentElement) {
        const cs = getComputedStyle(a)
        // A box-less ancestor (display: contents, the log line's own pane frame) clips nothing.
        if (cs.display === 'contents' || (cs.overflowY === 'visible' && cs.overflowX === 'visible')) continue
        const q = a.getBoundingClientRect()
        r.left = Math.max(r.left, q.left); r.top = Math.max(r.top, q.top); r.right = Math.min(r.right, q.right); r.bottom = Math.min(r.bottom, q.bottom)
      }
      if (r.right - r.left < 1 || r.bottom - r.top < 1) return label(el)
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2
      const t = document.elementFromPoint(Math.min(Math.max(x, 0), innerWidth - 1), Math.min(Math.max(y, 0), innerHeight - 1))
      return parked.some((p) => p.contains(t)) ? label(el) + (window.__RF_DEBUG ? ' ' + JSON.stringify({ el: [r.top, r.bottom], parked: parked.map((p) => { const q = p.getBoundingClientRect(); return [q.top, q.bottom] }), win: innerHeight, scroll: fr().scrollTop }) : '') : ''
    },
  }
  return 1
})()`

/** Phone's fold: the three controls' boxes, the dock's height, the log cell's and the keyer's boxes, the keyer's state. */
const FOLD = `(() => {
  const fr = document.querySelector('main.board-frame[data-frame="phone"]')
  const box = (sel) => { const el = fr.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  return { ptt: box('.ph-ptt'), lock: box('.ph-lock'), stop: box(':scope > .cockpit-txstrip .op-btn.stop'), dockH: box(':scope > .cockpit-txdock')?.h, log: box('.cockpit-txdock .radio-dock-log'), keyer: box('.cockpit-txdock .ph-keyer-dock'), open: fr.querySelector('.ph-keyer-fold')?.getAttribute('aria-expanded') === 'true' }
})()`
const same = (p, q) => p && q && Math.abs(p.x - q.x) <= 0.5 && Math.abs(p.y - q.y) <= 0.5 && Math.abs(p.w - q.w) <= 0.5 && Math.abs(p.h - q.h) <= 0.5

async function openPage(route, keySel, [size, scale], css = null, voiceMessages = null, store = null) {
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
  await evaluate(`localStorage.clear(); localStorage.setItem('nexus.workspace','dx'); localStorage.setItem('tempo-theme','dark'); localStorage.setItem('nexus.locale','en'); ${scale ? `localStorage.setItem('nexus-ui-scale-mode', ${JSON.stringify(scale)});` : ''} ${voiceMessages ? `localStorage.setItem('probe.voiceMessages', ${JSON.stringify(JSON.stringify(voiceMessages))});` : ''} ${Object.entries(store ?? {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')} 1`)
  await call('Page.navigate', { url: `${origin}/#${route}` })
  let ok = false
  for (let i = 0; i < 120 && !ok; i++) {
    await sleep(250)
    ok = await evaluate(`${HELPERS(route, keySel)} && window.__rf.ready()`).catch(() => false)
  }
  if (ok && css) await evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)
  if (ok) await sleep(1200)
  return { ok, evaluate, call, close: () => browser.call('Target.closeTarget', { targetId }) }
}

// Check (o): the languages, what VFO B's panel is told, and how its words stand.
const VFOB_LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const VFOB_STATES = [
  ['split off, unreadable', { catOk: true, splitTxMhz: null, activeVfo: 'A', vfoB: { unreadable: true, splitOff: true } }],
  ...['USB', 'PKTUSB'].map((mode) => [`split off, ${mode}`, { catOk: true, vfoB: { mhz: 144.2, mode, unreadable: false, splitOff: true } }]),
  ['split not known, PKTUSB', { catOk: true, vfoB: { mhz: 144.2, mode: 'PKTUSB', unreadable: false } }],
  ['unreadable', { catOk: true, vfoB: { unreadable: true } }],
  ['not read yet', { catOk: true, vfoB: null }],
  ['on VFO B', { catOk: true, activeVfo: 'B', vfoB: null }],
  ['no CAT', { catOk: null, activeVfo: 'A', vfoB: null }],
]
const VFOB_WORDS = `(() => {
  const panel = [...document.querySelectorAll('.radio-vfo-sub')].find((e) => e.offsetParent !== null)
  if (!panel) return null
  const P = panel.getBoundingClientRect()
  const words = [...panel.querySelectorAll('.radio-vfo-note, .radio-vfo-why')].map((e) => {
    const g = document.createRange(); g.selectNodeContents(e)
    const t = g.getBoundingClientRect(), b = e.getBoundingClientRect(), row = e.parentElement.getBoundingClientRect()
    const over = [['its box', b], ['the row', row], ['the panel', P]].filter(([, r]) => t.left < r.left - 0.5 || t.right > r.right + 0.5 || t.top < r.top - 1.5 || t.bottom > r.bottom + 1.5)
    return { text: e.textContent, note: e.classList.contains('radio-vfo-note'), cut: over.length ? over.map(([n, r]) => n + ' ' + t.width.toFixed(0) + '×' + t.height.toFixed(0) + ' in ' + r.width.toFixed(0) + '×' + r.height.toFixed(0)).join(', ') : null }
  })
  return { words, why: !!panel.querySelector('.radio-vfo-why'), h: P.height }
})()`
let wordControl = false

/** Checks (a) and (b) on an open page: the problems found. */
async function scrollChecks(p, at, keyName) {
  const reds = []
  const range = await p.evaluate('window.__rf.range()')
  for (let k = 0; k <= 6; k++) {
    const y = Math.round((range * k) / 6)
    await p.evaluate(`window.__rf.to(${y})`)
    await sleep(60)
    const m = await p.evaluate('window.__rf.at()')
    if (!m.stop.whole || !m.stop.top) reds.push(`${at}: Stop TX ${!m.stop.whole ? 'not whole in the window' : 'covered'} at scroll ${y} of ${range}`)
    if (!m.key.whole || !m.key.top) reds.push(`${at}: ${keyName} ${!m.key.whole ? 'not whole in the window' : 'covered'} at scroll ${y} of ${range}`)
  }
  const reached = new Map()
  for (let y = 0; y <= range + 5; y += 6) {
    await p.evaluate(`window.__rf.to(${Math.min(y, range)})`)
    await sleep(15)
    for (const [i, c] of (await p.evaluate('window.__rf.reach()')).entries()) reached.set(i, { label: c.label, ok: (reached.get(i)?.ok ?? false) || c.ok })
  }
  for (const [i, c] of reached) if (!c.ok && (await p.evaluate(`window.__rf.reachInner(${i})`))) reached.set(i, { ...c, ok: true })
  const lost = [...reached.values()].filter((c) => !c.ok).map((c) => c.label)
  if (lost.length) reds.push(`${at}: ${lost.length} of ${reached.size} strip and dock controls never whole and topmost at any scroll position: ${lost.join(' · ')}`)
  await p.evaluate('window.__rf.to(0)')
  return { reds, range, controls: reached.size }
}

/** Check (d) on an open page: the Tab stops left under a parked surface. */
async function tabWalk(p) {
  await p.evaluate(`(() => { window.__RF_DEBUG = ${process.env.RADIOFRAME_DEBUG === '1'}; const f = document.querySelector('main.board-frame[data-frame] :is(button, input, select)'); f?.focus({ preventScroll: true }); return 1 })()`)
  const hidden = new Set()
  for (let i = 0; i < 120; i++) {
    await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await sleep(20)
    const h = await p.evaluate('window.__rf.focusHidden()')
    if (h) hidden.add(h)
  }
  await p.evaluate('window.__rf.to(0)')
  return [...hidden]
}

const reds = []
let drew = true
let foldControl = false
/** Check (c) on an open Phone page, and its control once: the line printed for it. */
async function foldCheck(p, at) {
  let foldLine = ''
  const fold = async () => {
    await p.evaluate(`document.querySelector('main.board-frame[data-frame="phone"] .ph-keyer-fold').click(); 1`)
    await sleep(500)
    return p.evaluate(FOLD)
  }
  const a = await p.evaluate(FOLD)
  const b = await fold()
  const c = await fold()
  for (const k of ['ptt', 'lock', 'stop']) {
    if (!same(a[k], b[k])) reds.push(`${at}: folding the voice keyer moved ${k} (${JSON.stringify(a[k])} → ${JSON.stringify(b[k])})`)
    if (!same(a[k], c[k])) reds.push(`${at}: opening the voice keyer again moved ${k}`)
  }
  if (Math.abs((a.dockH ?? 0) - (b.dockH ?? 0)) > 0.5) reds.push(`${at}: folding the voice keyer changed the dock's height (${a.dockH} → ${b.dockH})`)
  // The fold did something: the keyer's state flipped and its box changed (in the row its width, the log line
  // taking the room; stacked or folded its height).
  const moved = (p, q) => !p || !q || Math.abs(p.w - q.w) >= 1 || Math.abs(p.h - q.h) >= 1
  if (a.open === b.open || !moved(a.keyer, b.keyer)) reds.push(`${at}: the fold changed nothing (open ${a.open}→${b.open}, the keyer ${JSON.stringify(a.keyer)}→${JSON.stringify(b.keyer)}): check (c) proves nothing`)
  foldLine = `; fold: PTT y ${a.ptt?.y.toFixed(1)}/${b.ptt?.y.toFixed(1)}, Stop TX y ${a.stop?.y.toFixed(1)}/${b.stop?.y.toFixed(1)}, keyer ${a.keyer?.w.toFixed(0)}×${a.keyer?.h.toFixed(0)}/${b.keyer?.w.toFixed(0)}×${b.keyer?.h.toFixed(0)}, log ${a.log?.w.toFixed(0)}/${b.log?.w.toFixed(0)}`
  if (!foldControl) {
    // The planted fault: the dock a column of its parts' own heights, the keyer under the PTT row.
    await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ".cockpit-txdock.radio-dock { display: flex !important; flex-direction: column !important; height: auto !important; --radio-dock-row: auto !important; --radio-dock-keys: auto !important } .cockpit-txdock.radio-dock > * { flex: 0 0 auto !important; height: auto !important } .cockpit-txdock.radio-dock > .ph-keyer-dock { order: 9 !important }"; document.head.appendChild(s); return 1 })()`)
    await sleep(300)
    const q0 = await p.evaluate(FOLD)
    const q1 = await fold()
    foldControl = !same(q0.ptt, q1.ptt)
    console.log(`radioframe: CONTROL at ${at}: the keyer below PTT, a fold ${foldControl ? 'moved PTT (caught)' : 'did NOT move PTT'}`)
  }
  return foldLine
}

let reachControl = false
let stageControl = false
/** Check (e): Stop TX's place and whether it is topmost, the frame's width, the head's widgets in order, and the head's
 *  controls a cell cuts (a control wider than what its cell shows of it). */
const STAGE = `(() => {
  const fr = [...document.querySelectorAll('main.board-frame[data-frame]')].find((f) => f.offsetParent !== null)
  const b = fr.querySelector(':scope > .cockpit-txstrip .op-btn.stop').getBoundingClientRect()
  const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
  const cut = []
  for (const el of fr.querySelectorAll('.board-head :is(button, input, select)')) {
    const r = el.getBoundingClientRect()
    if (r.width < 1) continue
    const cell = el.closest('.board-cell').getBoundingClientRect()
    if (r.right > cell.right + 1 || r.left < cell.left - 1) cut.push((el.getAttribute('aria-label') || el.textContent || el.title || el.className).trim().slice(0, 30))
  }
  return { y: b.top, top: !!(t && t.closest('.op-btn.stop')), w: fr.getBoundingClientRect().width, head: [...fr.querySelectorAll('.board-head [data-widget]')].map((e) => e.dataset.widget).join(','), cut }
})()`
/** A control's place, and whether it is whole in the window and topmost, for check (e); and the ⊞ Panels tick of the
 *  large TX meters pane. From the transmit review's probe. */
const POS = `(() => {
  const fr = [...document.querySelectorAll('main.board-frame[data-frame]')].find((f) => f.offsetParent !== null)
  const one = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { x: +b.left.toFixed(1), y: +b.top.toFixed(1), whole: b.top >= -0.5 && b.bottom <= innerHeight + 0.5 && b.left >= -0.5 && b.right <= innerWidth + 0.5, top: !!t && (t === el || el.contains(t)) } }
  return { w: fr.getBoundingClientRect().width, stop: one(fr.querySelector(':scope > .cockpit-txstrip .op-btn.stop')), key: one(fr.querySelector('.ph-ptt, .cw-send-btn')), lock: one(fr.querySelector('.ph-lock')), meters: !!fr.querySelector('[data-pane="txMetersPane"]'), scrollRange: fr.scrollHeight - fr.clientHeight, dbg: { vp: document.documentElement.getAttribute('data-viewport'), tier: fr.getAttribute('data-tier'), headH: Math.round(fr.querySelector('.board-head')?.getBoundingClientRect().height ?? -1), arr: [...new Set([...fr.querySelectorAll('[data-arranged]')].map((e) => e.dataset.arranged))].join(','), cells: [...fr.querySelectorAll('.board-head .board-cell')].map((c) => [...c.querySelectorAll('[data-widget]')].map((w) => w.dataset.widget).join('+') + ':' + Math.round(c.getBoundingClientRect().width) + 'x' + Math.round(c.getBoundingClientRect().height)).join(' '), headCols: getComputedStyle(fr.querySelector('.board-head') ?? fr).gridTemplateColumns, canvasH: Math.round(fr.querySelector('.board-canvas')?.getBoundingClientRect().height ?? -1), attrs: [...fr.attributes].map((a) => a.name + '=' + a.value).join(' ').slice(0, 300) } }
})()`
const TOGGLE_METERS = `(async () => {
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0
  const btn = [...document.querySelectorAll('main .panels-menu-btn, .board-tools .panels-menu-btn')].find(vis)
  if (!btn) return null
  btn.click()
  await new Promise((r) => setTimeout(r, 300))
  const box = [...document.querySelectorAll('.panels-menu-pop label')].find((l) => l.textContent.trim() === 'TX Meters, large')?.querySelector('input')
  if (box) box.click()
  await new Promise((r) => setTimeout(r, 100))
  if (btn.getAttribute('aria-expanded') === 'true') btn.click()
  btn.blur()
  return box ? 'ticked' : null
})()`
/** Check (l): untick one ⊞ Panels entry by its label with a real click; whether the entry was there. */
const UNTICK = (label) => `(async () => {
  const vis = (el) => el && el.closest('[hidden]') == null && el.getBoundingClientRect().width > 0
  const btn = [...document.querySelectorAll('main .panels-menu-btn, .board-tools .panels-menu-btn')].find(vis)
  if (!btn) return null
  btn.click()
  await new Promise((r) => setTimeout(r, 300))
  const box = [...document.querySelectorAll('.panels-menu-pop label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)})?.querySelector('input')
  const was = box ? box.checked : null
  if (box) box.click()
  await new Promise((r) => setTimeout(r, 100))
  if (btn.getAttribute('aria-expanded') === 'true') btn.click()
  btn.blur()
  return was
})()`
/** Check (n): a frame's scroll range, and the canvas's panes not whole above the dock (their foot past the dock's top
 *  or the window's, or something else the topmost thing 2 px over it); with the band grid's cells and height, for the
 *  rows with bands added. */
const FIT = (route) => `(() => {
  const fr = document.querySelector('main.board-frame[data-frame="${route}"]')
  const dock = fr.querySelector(':scope > .cockpit-txdock').getBoundingClientRect()
  const panes = [...fr.querySelectorAll('.board-canvas [data-pane]')].filter((e) => e.getBoundingClientRect().height > 0 && !e.parentElement.closest('[data-pane]'))
  const cut = []
  for (const e of panes) {
    const r = e.getBoundingClientRect()
    const t = document.elementFromPoint(r.left + r.width / 2, r.bottom - 2)
    if (r.bottom > dock.top + 0.5 || r.bottom > innerHeight + 0.5 || !t || !e.contains(t)) cut.push(e.dataset.pane + ' foot ' + Math.round(r.bottom) + ' dock ' + Math.round(dock.top))
  }
  const grid = fr.querySelector('.rw-bands')
  const cells = grid ? [...grid.querySelectorAll('.rw-band')] : []
  // A cell's number past the cell's own edges (the 1.25cm label spilled over both dashed edges in a six-across grid).
  const spill = cells.filter((c) => { const r = c.getBoundingClientRect(), n = c.querySelector('.rw-band-num').getBoundingClientRect(); return n.left < r.left - 0.5 || n.right > r.right + 0.5 }).map((c) => c.dataset.band)
  // A horizontal scrollbar inside the grid: its box less its content height (the grid has no border).
  const hbar = grid ? grid.offsetHeight - grid.clientHeight : 0
  return { range: fr.scrollHeight - fr.clientHeight, panes: panes.length, cut, cells: cells.length, gridH: grid ? grid.getBoundingClientRect().height : null, spill, hbar }
})()`
/** Is the band's cell whole inside the grid's own box (the grid scrolls inside itself)? Within 1 px: a scroll position
 *  is whole pixels, so the grid's last row can stand up to a pixel under a 60.2 px box at the end of its scroll. */
const BAND_IN_VIEW = (route, band) => `(() => {
  const grid = document.querySelector('main.board-frame[data-frame="${route}"] .rw-bands')
  const c = grid && grid.querySelector('.rw-band[data-band="${band}"]')
  if (!c) return null
  const g = grid.getBoundingClientRect(), r = c.getBoundingClientRect()
  return r.top >= g.top - 1 && r.bottom <= g.bottom + 1
})()`
const PHONE_FIT = FIT('phone')
/** Check (n) WITH BANDS ADDED in Settings ▸ Station ▸ My bands (`addedBands` over the fixture): one band (70 cm, the
 *  common case) and every band there is. A band beyond the stock twelve grew the head a row a band line, so the frame
 *  scrolled 16 px at the floor screen with one and 80 px with all 26, and the parked dock covered the foot of the
 *  canvas's panes. The grid keeps its stock height and scrolls inside itself, so the frame is as it is with none: the
 *  rows read (n) on Phone and CW, the grid's cell count (else the row reads nothing it was meant to), and the grid's
 *  height against the stock page's. */
const EXTRA_BANDS = ['2200m', '630m', '8m', '5m', '4m', '1.25m', '70cm', '33cm', '23cm', '13cm', '9cm', '6cm', '3cm', '1.25cm']
const ADDED_ROWS = [['one band added (70cm)', ['70cm'], 13, null], ['every band added', EXTRA_BANDS, 26, null], ['every band added, Text size Larger', EXTRA_BANDS, 26, 'larger']]
let fitRead = 0
let fitControl = false
let airControl = false
let meterControl = false
/** Press the global bar's Dashboard button. */
const STAGE_OPEN = `(() => { const d = [...document.querySelectorAll('button')].find((x) => /dashboard/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.title || '') + ' ' + (x.textContent || '')) && !x.closest('main')); if (d) d.click(); return !!d })()`
try {
  for (const [name, route, keySel] of runs('scroll') ? VIEWS : []) {
    const keyName = route === 'phone' ? 'PTT' : 'Send'
    for (const entry of RUN_SIZES) {
      const at = `${name} ${entry[0].name ?? `${entry[0].w}×${entry[0].h}`} ${entry[1] ?? 'fit'}`
      const p = await openPage(route, keySel, entry)
      if (!p.ok) {
        drew = false
        console.log(`radioframe: ${at}: the screen never drew its frame`)
        await p.close()
        continue
      }
      // (n) as opened, before the checks below scroll, Tab and fold it.
      let fitLine = ''
      // The page as opened is the stock one the rows with bands added are held to; they open after it closes (a page
      // with bands added writes the My bands mirror, and every open page of the origin follows it).
      const stock = entry[1] === '100' && entry[0] === FLOOR ? await p.evaluate(FIT(route)) : null
      if (route === 'phone' && entry[1] === '100' && (entry[0] === FLOOR || entry[0] === FHD)) {
        const f = await p.evaluate(PHONE_FIT)
        fitRead++
        if (f.range > 0) reds.push(`${at}: (n) the frame scrolls ${f.range} px`)
        if (f.panes === 0) reds.push(`${at}: (n) no pane in the canvas to read`)
        if (f.cut.length) reds.push(`${at}: (n) not whole above the dock: ${f.cut.join(' · ')}`)
        fitLine = `; as opened: scroll ${f.range} px, ${f.panes} canvas panes, ${f.cut.length} cut`
        if (entry[0] === FHD && !fitControl) {
          const c = await openPage(route, keySel, entry, 'main.board-frame[data-frame="phone"] .board-head { --board-head-fill: 19.2em !important }')
          const g = c.ok ? await c.evaluate(PHONE_FIT) : null
          await c.close()
          fitControl = !!g && g.range > 0 && g.cut.length > 0
          console.log(`radioframe: CONTROL — Phone at ${FHD.name} with its head's fill row at the shared 19.2em: ${fitControl ? `caught (scrolls ${g.range} px, ${g.cut.length} cut)` : 'NOT caught'}`)
        }
      }
      const s = await scrollChecks(p, at, keyName)
      reds.push(...s.reds)
      const hidden = await tabWalk(p)
      if (hidden.length) reds.push(`${at}: Tab leaves the focus under a parked surface on ${hidden.length}: ${hidden.join(' · ')}`)
      let foldLine = ''
      if (route === 'phone') foldLine = await foldCheck(p, at)
      console.log(`radioframe: ${at}: scrolls ${s.range} px, ${s.controls} strip and dock controls${foldLine}${fitLine}`)
      await p.close()
      if (stock) {
        // (n) with bands added, on both screens: a page of its own each, held to the stock page.
        for (const [what, bands, cells, text] of ADDED_ROWS) {
          const textSize = text ? { 'nexus-text-size': text } : {}
          // A text size is held to its own stock page: the stock grid is taller at Larger.
          let base = stock
          if (text) {
            const b = await openPage(route, keySel, entry, null, null, textSize)
            base = b.ok ? await b.evaluate(FIT(route)) : null
            await b.close()
            if (!base) { drew = false; console.log(`radioframe: ${at} ${what}: the stock page never drew its frame`); continue }
          }
          const q = await openPage(route, keySel, entry, null, null, { ...textSize, 'probe.settingsPatch': JSON.stringify({ addedBands: bands }) })
          const f = q.ok ? await q.evaluate(FIT(route)) : null
          // The band the radio is on is always in view: with every band added the last cell (1.25 cm) is under the
          // grid's foot as opened on 20 m (else the grid does not scroll and this reads nothing), and in view once the
          // radio goes there.
          let onLast = null
          if (f && cells === 26) {
            const before = await q.evaluate(BAND_IN_VIEW(route, '1.25cm'))
            await q.evaluate(`(window.__push({ band: '1.25cm', dialMhz: 24192.1 }), 1)`)
            await sleep(400)
            const after = await q.evaluate(BAND_IN_VIEW(route, '1.25cm'))
            onLast = { before, after }
            if (before !== false) reds.push(`${at} ${what}: the 1.25cm cell is in view on 20 m, so the grid does not scroll and the radio's band check reads nothing`)
            if (after !== true) reds.push(`${at} ${what}: the radio on 1.25cm, its cell is not in view in the grid`)
          }
          await q.close()
          fitRead++
          if (!f) { drew = false; console.log(`radioframe: ${at} ${what}: the screen never drew its frame`); continue }
          if (f.cells !== cells) reds.push(`${at} ${what}: (n) the band grid drew ${f.cells} cells, not ${cells}; the row reads nothing it was meant to`)
          if (f.range > base.range) reds.push(`${at} ${what}: (n) the frame scrolls ${f.range} px (${base.range} with none added)`)
          const pane = (c) => c.split(' ')[0]
          const cut = f.cut.filter((c) => !base.cut.some((x) => pane(x) === pane(c)))
          if (cut.length) reds.push(`${at} ${what}: (n) not whole above the dock: ${cut.join(' · ')}`)
          if (f.hbar > 1) reds.push(`${at} ${what}: the band grid draws a horizontal scrollbar, ${f.hbar} px of its height`)
          if (f.spill.length) reds.push(`${at} ${what}: a band's number runs past its cell: ${f.spill.join(' · ')}`)
          if (Math.abs(f.gridH - base.gridH) > 0.5) reds.push(`${at} ${what}: (n) the band grid is ${f.gridH.toFixed(1)} px tall, ${base.gridH.toFixed(1)} with none added`)
          console.log(`radioframe: ${at} ${what}: ${f.cells} cells, grid ${f.gridH.toFixed(1)} px (stock ${base.gridH.toFixed(1)}), scroll ${f.range} px (stock ${base.range}), ${f.panes} canvas panes, ${cut.length} cut beyond stock's ${base.cut.length}, sideways bar ${f.hbar} px${onLast ? `, 1.25cm in view on 20 m ${onLast.before} / on 1.25cm ${onLast.after}` : ''}`)
        }
      }
    }
  }
  // (c) AT EVERY MATRIX ENTRY (probe/sizes.mjs MATRIX, the spec's "PTT, Lock and Stop TX measured identical folded and
  // unfolded at every matrix entry"), the screens the scroll checks above did not already open: Phone as it opens, Stop TX
  // and PTT whole and topmost, and the fold.
  const done = new Set(RUN_SIZES.map(([sz]) => sz.name))
  for (const sz of process.env.RADIOFRAME_SIZES || !runs('matrix') ? [] : MATRIX.filter((m) => !done.has(m.name))) {
    const at = `Phone ${sz.name} 100`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'])
    if (!p.ok) {
      drew = false
      console.log(`radioframe: ${at}: the screen never drew its frame`)
      await p.close()
      continue
    }
    const m = await p.evaluate('window.__rf.at()')
    if (!m.stop.whole || !m.stop.top) reds.push(`${at}: Stop TX ${!m.stop.whole ? 'not whole in the window' : 'covered'} as the screen opens`)
    if (!m.key.whole || !m.key.top) reds.push(`${at}: PTT ${!m.key.whole ? 'not whole in the window' : 'covered'} as the screen opens`)
    console.log(`radioframe: ${at} (matrix)${await foldCheck(p, at)}`)
    await p.close()
  }
  // (o) VFO B'S PANEL CUTS NONE OF ITS WORDS, in the nine languages at the floor screen, on both screens: split off as
  // the radio says it beside the widest mode tags, with a frequency and without, and every reason for having none.
  for (const [name, route, keySel] of process.env.RADIOFRAME_SIZES || !runs('matrix') ? [] : VIEWS) {
    for (const locale of VFOB_LOCALES) {
      const at = `${name} ${FLOOR.name} 100 ${locale}`
      const p = await openPage(route, keySel, [FLOOR, '100'], null, null, { 'nexus.locale': locale })
      if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
      const said = new Set()
      let h = null
      for (const [what, radio] of VFOB_STATES) {
        await p.evaluate(`(window.__push(${JSON.stringify(radio)}), 1)`)
        await sleep(250)
        const m = await p.evaluate(VFOB_WORDS)
        if (!m) { reds.push(`${at}: no VFO B panel`); break }
        for (const w of m.words) said.add(w.text)
        for (const w of m.words) if (w.cut) reds.push(`${at}: VFO B's "${w.text}" is cut (${what}): ${w.cut}`)
        h ??= m.h
        if (Math.abs(m.h - h) > 0.5) reds.push(`${at}: VFO B's panel is ${m.h.toFixed(1)} px tall and was ${h.toFixed(1)} (${what})`)
        if (/unreadable/.test(what) && !m.why) reds.push(`${at}: no reason shown (${what}): check (o) proves nothing here`)
      }
      console.log(`radioframe: ${at}: VFO B says ${[...said].join(' | ')}`)
      if (name === 'Phone' && locale === 'en') {
        await p.evaluate(`(window.__push(${JSON.stringify(VFOB_STATES[0][1])}), 1)`)
        await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.radio-vfo-sub .radio-vfo-note { max-width: 6em } .radio-vfo-why { white-space: nowrap !important; overflow: hidden; max-width: 6em }'; document.head.appendChild(s); return 1 })()`)
        await sleep(250)
        const m = await p.evaluate(VFOB_WORDS)
        wordControl = m.words.some((w) => w.cut && w.note) && m.words.some((w) => w.cut && !w.note)
        console.log(`radioframe: CONTROL — VFO B's words given too little room: ${wordControl ? 'cut (caught)' : 'NOT caught'}`)
      }
      await p.close()
    }
  }
  if (runs('matrix') && !process.env.RADIOFRAME_SIZES && VIEWS.some(([n]) => n === 'Phone') && !wordControl) reds.push("VFO B's words given too little room were found whole: check (o) cannot fail")
  // (e) NEITHER THE DASHBOARD NOR THE LARGE TX METERS PANE MOVES STOP TX: at every entry of the screen matrix, the
  // ultra-wides and three windows between, both screens, through five states (as opened; the side column open; the
  // large TX meters pane ticked on too; the side column closed; the pane off again) Stop TX and the keep row's key
  // are at the same place (to 0.5 px), whole and topmost; with the column open the frame is narrower where the window
  // has room for it, the head is the same widgets in the same order and no head control is cut by its cell.
  if (!process.env.RADIOFRAME_SIZES && runs('stage')) {
    const STAGE_SIZES = [...MATRIX, UWQHD, UW1600, UW5K, offMatrix(1280, 720), offMatrix(1600, 900), offMatrix(1024, 768)]
    let narrowed = 0
    for (const [name, route, keySel] of VIEWS) {
      for (const sz of STAGE_SIZES) {
        const at = `${name} ${sz.name ?? `${sz.w}×${sz.h}`} 100 (Dashboard, meters pane)`
        const p = await openPage(route, keySel, [sz, '100'])
        if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
        const h0 = await p.evaluate(STAGE)
        const s0 = await p.evaluate(POS)
        const opened = await p.evaluate(STAGE_OPEN); await sleep(1500)
        const s1 = await p.evaluate(POS)
        const h1 = await p.evaluate(STAGE)
        const tog = await p.evaluate(TOGGLE_METERS); await sleep(1200)
        const s2 = await p.evaluate(POS)
        await p.evaluate(STAGE_OPEN); await sleep(1500)
        const s3 = await p.evaluate(POS)
        await p.evaluate(TOGGLE_METERS); await sleep(1200)
        const s4 = await p.evaluate(POS)
        const states = [s0, s1, s2, s3, s4]
        const ys = (k) => states.map((s) => (s[k] ? `${s[k].x},${s[k].y}${s[k].whole && s[k].top ? '' : !s[k].whole ? '!W' : '!T'}` : 'none')).join('/')
        // Held to its place wherever it is whole as the screen opens; a window too small for that is checks (a) and (b)'s.
        for (const k of ['stop', 'key']) {
          if (states.some((s) => s[k] && s0[k] && Math.abs(s[k].y - s0[k].y) > 0.5)) reds.push(`${at}: ${k === 'stop' ? 'Stop TX' : 'the keep row\'s key'} moved across the states ${ys(k)}`)
          if (s0[k]?.whole && s0[k]?.top && states.some((s) => !s[k] || !s[k].whole || !s[k].top)) reds.push(`${at}: ${k === 'stop' ? 'Stop TX' : 'the keep row\'s key'} not whole and topmost in some state ${ys(k)}`)
        }
        if (!opened) reds.push(`${at}: no Dashboard button: check (e) proves nothing here`)
        if (!tog || !s2.meters || s4.meters) reds.push(`${at}: the large TX meters pane was not ticked on and off (${states.map((s) => (s.meters ? 1 : 0)).join('')}): check (e) proves nothing here`)
        if (s1.w < s0.w - 40) narrowed++
        if (h0.head !== h1.head) reds.push(`${at}: the head re-arranged (${h0.head} → ${h1.head})`)
        if (h1.cut.length) reds.push(`${at}: ${h1.cut.length} head controls cut by their cell: ${h1.cut.join(' · ')}`)
        if (!stageControl && s1.w < s0.w - 40) {
          // The planted fault: the window's class taken down a step, which is what the frame's own width did.
          const q0 = await p.evaluate(POS)
          await p.evaluate(`(() => { document.documentElement.setAttribute('data-viewport', 'md'); return 1 })()`)
          await sleep(1200)
          const q1 = await p.evaluate(POS)
          stageControl = Math.abs(q1.stop.y - q0.stop.y) > 0.5
          console.log(`radioframe: CONTROL at ${at}: the width class a step down, Stop TX ${stageControl ? 'moved (caught)' : 'did NOT move'}`)
        }
        console.log(`radioframe: ${at}: frame ${states.map((s) => s.w.toFixed(0)).join('/')} px, Stop TX ${ys('stop')}, key ${ys('key')}`)
        await p.close()
      }
    }
    if (narrowed < VIEWS.length * 8) reds.push(`the side column narrowed the frame on only ${narrowed} pages: check (e) did not exercise it`)
    // (l) ON THE AIR, THE BAND ACTIVITY TICK MOVES NOTHING; its control, the refusal taken away, must move Stop TX.
    const controlMoved = []
    for (const [name, route, keySel] of VIEWS) {
      for (const sz of [FLOOR, FHD]) {
        for (const control of [false, true]) {
          const at = `${name} ${sz.name} 100 (on the air, Band Activity unticked${control ? '; CONTROL: the refusal taken away' : ''})`
          const p = await openPage(route, keySel, [sz, '100'])
          if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
          if (control) await p.evaluate('(globalThis.__rfNoAirRefusal = true, 1)')
          await p.evaluate('(window.__push({ transmitting: true }), 1)'); await sleep(1200)
          const onAir = await p.evaluate(`!!document.querySelector('main.board-frame[data-frame="${route}"] .radio-vfo-state.tx')`)
          const s0 = await p.evaluate(POS)
          const was = await p.evaluate(UNTICK('Band Activity')); await sleep(1200)
          const s1 = await p.evaluate(POS)
          const dy = s1.stop && s0.stop ? s1.stop.y - s0.stop.y : NaN
          if (!onAir || was !== true) reds.push(`${at}: ${!onAir ? 'the screen is not on the air' : 'no ticked Band Activity entry'}: check (l) proves nothing here`)
          else if (control) controlMoved.push(Math.abs(dy) > 0.5)
          else {
            if (!(Math.abs(dy) <= 0.5)) reds.push(`${at}: Stop TX moved ${dy.toFixed(1)} px (y ${s0.stop?.y} → ${s1.stop?.y})`)
            if (!s1.stop?.whole || !s1.stop?.top) reds.push(`${at}: Stop TX not whole and topmost after the tick`)
          }
          console.log(`radioframe: ${at}: Stop TX y ${s0.stop?.y} → ${s1.stop?.y} (${Number.isNaN(dy) ? '?' : dy.toFixed(1)} px), head ${s0.dbg.headH} → ${s1.dbg.headH} px`)
          await p.close()
        }
      }
    }
    airControl = controlMoved.length === VIEWS.length * 2 && controlMoved.every(Boolean)
    console.log(`radioframe: CONTROL — the on-air refusal taken away: ${airControl ? 'the Band Activity tick moved Stop TX at every window (caught)' : `NOT caught (${controlMoved.map((m) => (m ? 'moved' : 'held')).join('/')})`}`)
  } else { stageControl = true; airControl = true }
  // (m) THE TX STRIP'S NEEDLE METERS STAY IN THE STRIP, the faces readable, every control in reach (#613).
  if (!process.env.RADIOFRAME_SIZES && runs('stage')) {
    const METER_SIZES = [FLOOR, offMatrix(1440, 900), offMatrix(1536, 864), offMatrix(1600, 900), offMatrix(1680, 1050), FHD, offMatrix(2560, 1440), UWQHD]
    const SPILL_CSS = '.ph-txmeters.inline.strip.needle { grid-template-columns: clamp(20em, calc(var(--vw-eff, 100vw) - var(--dash-rail-taken, 0px) - 57em), 43em) !important } .cockpit-txstrip-meters-needle { flex-grow: 1 !important; --txstrip-meters-col-floor: 0 !important }'
    const SHARE_CSS = '.cockpit-txstrip-meters-needle { flex-grow: 1 !important }'
    const IN_STRIP = (keySel) => `(() => {
      const KEY_SEL = ${JSON.stringify(keySel)}
      const fr = [...document.querySelectorAll('main.board-frame[data-frame]')].find((f) => f.offsetParent !== null)
      const strip = fr?.querySelector(':scope > .cockpit-txstrip'), cell = strip?.querySelector('.cockpit-txstrip-meters-needle')
      if (!strip || !cell) return null
      const S = strip.getBoundingClientRect(), C = cell.getBoundingClientRect()
      const name = (e) => String(e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || e.getAttribute('class') || e.tagName).trim().slice(0, 24)
      const past = []
      for (const e of [...cell.querySelectorAll('*'), strip.querySelector('.txmeters-pane-toggle')].filter(Boolean)) {
        const r = e.getBoundingClientRect()
        if (r.width < 1 || r.height < 1) continue
        const limit = cell.contains(e) ? Math.min(S.right, C.right, innerWidth) : Math.min(S.right, innerWidth)
        if (r.right > limit + 0.5) past.push(name(e) + ' +' + (r.right - limit).toFixed(0))
      }
      const cut = [...cell.querySelectorAll('.ph-txneedle')].flatMap((f) => {
        const F = f.getBoundingClientRect(), b = f.querySelector('.ph-txneedle-band')?.getBoundingClientRect()
        return b && (b.left < F.left - 0.5 || b.right > F.right + 0.5) ? [(f.querySelector('.ph-txneedle-label')?.textContent ?? '?') + ' ' + F.width.toFixed(0) + '/' + b.width.toFixed(0)] : []
      })
      const buried = [...cell.querySelectorAll('button, input, select, [role="slider"], [role="button"]')].flatMap((e) => {
        const r = e.getBoundingClientRect()
        if (r.width < 1) return []
        const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return t && (t === e || e.contains(t)) ? [] : [name(e)]
      })
      // Whole in the window and the topmost thing at its centre.
      const seen = (el) => {
        if (!el) return false
        const b = el.getBoundingClientRect(), t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        return b.width > 0 && b.top >= -0.5 && b.bottom <= innerHeight + 0.5 && b.left >= -0.5 && b.right <= innerWidth + 0.5 && !!t && (t === el || el.contains(t))
      }
      const stop = seen(strip.querySelector('.op-btn.stop')), tune = seen(strip.querySelector('.op-btn.tune')), key = seen(fr.querySelector(KEY_SEL))
      return { past, cut, buried, stop, tune, key, faces: cell.querySelectorAll('.ph-txneedle').length, faceW: Math.round(cell.querySelector('.ph-txneedle')?.getBoundingClientRect().width ?? 0), cellW: Math.round(C.width) }
    })()`
    // THE TX CYCLE MOVES NOTHING: the strip's cells measured with TX off, receiving and transmitting (the snapshot pushed
    // as the station would send it); the TX-state caption is one width through all three (`.cockpit-txstrip-state`).
    const SWING = `(() => {
      const fr = [...document.querySelectorAll('main.board-frame[data-frame]')].find((f) => f.offsetParent !== null)
      const strip = fr?.querySelector(':scope > .cockpit-txstrip')
      const w = (sel) => +(strip?.querySelector(sel)?.getBoundingClientRect().width ?? -1).toFixed(2)
      return { cap: w(':scope > .cq-statecap'), word: strip?.querySelector(':scope > .cq-statecap')?.textContent ?? '', cell: w('.cockpit-txstrip-meters'), faces: w('.ph-txneedles') }
    })()`
    // EVERY OVER WORD IN EVERY CATALOGUE FITS THE CAPTION'S FLOOR: each of TX off, receiving and transmitting, in the nine
    // catalogues, drawn in a copy of the caption at its own width, is no wider than the caption standing in the strip.
    const OVER_WORDS = []
    for (const l of ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']) {
      const src = await readFile(join(UI, 'src', 'i18n', `${l}.ts`), 'utf8')
      for (const k of ['txOff', 'receiving', 'transmitting']) {
        const m = src.match(new RegExp(`['"]operate\\.strip\\.state\\.${k}['"]:\\s*(['"])(.*?)\\1`))
        if (!m) reds.push(`check (m): the ${l} catalogue has no operate.strip.state.${k}: the caption's words cannot be checked`)
        else OVER_WORDS.push({ l, k, text: m[2] })
      }
    }
    const WORDS_FIT = `(() => {
      const fr = [...document.querySelectorAll('main.board-frame[data-frame]')].find((f) => f.offsetParent !== null)
      const cap = fr?.querySelector(':scope > .cockpit-txstrip > .cq-statecap')
      if (!cap) return null
      const box = cap.getBoundingClientRect().width
      const wider = []
      for (const w of ${JSON.stringify(OVER_WORDS)}) for (const cls of ['off', 'rx', 'tx']) {
        const c = cap.cloneNode(false); c.classList.remove('off', 'rx', 'tx'); c.classList.add(cls); c.lang = w.l; c.textContent = w.text
        c.style.minWidth = '0'; c.style.width = 'max-content'; c.style.position = 'absolute'; c.style.visibility = 'hidden'
        cap.parentElement.appendChild(c)
        const own = c.getBoundingClientRect().width
        c.remove()
        if (own > box + 0.5) wider.push(w.l + ' "' + w.text + '" ' + own.toFixed(1) + ' > ' + box.toFixed(1))
      }
      return { box: +box.toFixed(1), n: ${OVER_WORDS.length} * 3, wider: [...new Set(wider)] }
    })()`
    const metersPage = async (route, keySel, sz, arrangement, css, words = false) => {
      const store = { 'nexus-txmeter-style': 'needle', [`nexus.${route}.arrangement`]: arrangement, 'probe.radio': JSON.stringify({ splitTxMhz: 14.21 }) }
      const p = await openPage(route, keySel, [sz, '100'], css, null, store)
      const m = p.ok ? await p.evaluate(IN_STRIP(keySel)) : null
      if (m) {
        m.swing = []
        for (const radio of [{ txEnabled: false, rigKeyed: false, transmitting: false }, { txEnabled: true }, { rigKeyed: true, transmitting: true }]) {
          await p.evaluate(`globalThis.__push(${JSON.stringify(radio)}), 1`)
          await sleep(400)
          m.swing.push(await p.evaluate(SWING))
        }
        await p.evaluate(`globalThis.__push(${JSON.stringify({ rigKeyed: false, transmitting: false })}), 1`)
        if (words) m.words = await p.evaluate(WORDS_FIT)
      }
      await p.close()
      return m
    }
    /** The cells' widths through the TX cycle, as one line; and whether any of them moved. */
    const swung = (m) => ['cap', 'cell', 'faces'].filter((k) => Math.max(...m.swing.map((x) => x[k])) - Math.min(...m.swing.map((x) => x[k])) > 0.5)
    for (const [name, route, keySel] of VIEWS) {
      for (const arrangement of ['strip', 'console']) {
        for (const sz of METER_SIZES) {
          const at = `${name} ${sz.name ?? `${sz.w}×${sz.h}`} 100 (${arrangement}, needle meters)`
          const m = await metersPage(route, keySel, sz, arrangement, null, sz === FLOOR && arrangement === 'strip')
          if (!m) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame or its strip's needle meters`); continue }
          if (m.faces !== 3) reds.push(`${at}: ${m.faces} needle faces in the strip, not 3: the check proves nothing here`)
          if (m.past.length) reds.push(`${at}: the meters run past the strip: ${m.past.slice(0, 4).join(', ')}`)
          if (m.cut.length) reds.push(`${at}: a face is narrower than its reading: ${m.cut.join(', ')}`)
          if (m.buried.length) reds.push(`${at}: a meters control is not the topmost thing at its centre: ${m.buried.join(', ')}`)
          if (!m.stop) reds.push(`${at}: Stop TX not whole and topmost`)
          if (!m.tune) reds.push(`${at}: Tune not whole and topmost`)
          if (!m.key) reds.push(`${at}: ${route === 'phone' ? 'PTT' : 'Send'} not whole and topmost`)
          const moved = swung(m)
          if (new Set(m.swing.map((x) => x.word)).size !== 3) reds.push(`${at}: the caption did not say three things through the TX cycle (${m.swing.map((x) => x.word).join(' / ')}): the check proves nothing here`)
          if (moved.length) reds.push(`${at}: the TX cycle changed ${moved.join(', ')}: ${m.swing.map((x) => `${x.word} cap ${x.cap} cell ${x.cell} faces ${x.faces}`).join(' → ')}`)
          if (m.words) {
            if (m.words.wider.length) reds.push(`${at}: an over word is wider than the TX-state caption's floor: ${m.words.wider.join(', ')}`)
            console.log(`radioframe: ${at}: ${m.words.n} over words of nine catalogues within the caption's ${m.words.box} px, ${m.words.wider.length} wider`)
          }
          console.log(`radioframe: ${at}: cell ${m.cellW} px, faces ${m.faceW} px each, ${m.past.length + m.cut.length + m.buried.length + moved.length} problems; through off/rx/tx: ${m.swing.map((x) => `cap ${x.cap} cell ${x.cell}`).join(' | ')}`)
        }
      }
    }
    const [name, route, keySel] = VIEWS[0]
    const spill = await metersPage(route, keySel, offMatrix(1600, 900), 'strip', SPILL_CSS)
    // The equal share on Phone at the floor screen, whichever screen this part runs: CW's strip carries less beside its
    // meters, and an equal share still leaves its faces their readings there.
    const share = await metersPage('phone', '.ph-ptt', FLOOR, 'strip', SHARE_CSS)
    // …and the caption at its words' own widths again: the TX cycle must move the meters.
    const free = await metersPage(route, keySel, offMatrix(1600, 900), 'strip', '.cockpit-txstrip-state { min-width: 0 !important }')
    const freeMoved = free ? swung(free) : []
    console.log(`radioframe: CONTROL — ${name} at 1600×900, the caption at its words' widths: ${freeMoved.includes('cell') ? `caught (${free.swing.map((x) => x.cell).join(' → ')})` : 'NOT caught'}`)
    meterControl = (spill?.past.length ?? 0) > 0 && (share?.cut.length ?? 0) > 0 && freeMoved.includes('cell')
    console.log(`radioframe: CONTROL — ${name}, the faces a fixed window-sized track at 1600×900: ${spill?.past.length ? `caught (${spill.past.slice(0, 2).join(', ')})` : 'NOT caught'}; Phone's cell an equal share at 1366×768: ${share?.cut.length ? `caught (${share.cut.join(', ')})` : 'NOT caught'}`)
  } else meterControl = true
  // (f) THE KEYER'S LABELS in the dock's row: every one whole at Full HD; CQ and 73 whole and every Play at least its
  // width before the 36 px Stop at the floor screen. The control: the slots squeezed into half the keyer's width.
  const DEFAULT_MESSAGES = [[1, 'CQ'], [2, 'My Call'], [3, 'Report'], [4, 'QRZ?'], [5, '73'], [6, 'Again'], [8, 'AGN']].map(([slot, label]) => ({ slot, label, file: '' }))
  const LABELS = `(() => {
    const d = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock:not([data-fold="on"]) .ph-keyer-dock')
    return d ? [...d.querySelectorAll('.vk-label')].map((l) => ({ text: l.textContent.trim(), w: Math.round(l.getBoundingClientRect().width * 10) / 10, cut: l.scrollWidth > l.clientWidth,
      play: Math.round(l.closest('.vk-play').getBoundingClientRect().width * 10) / 10 })) : null
  })()`
  let labelControl = !runs('scroll')
  // [screen, the labels that must be whole (null: all), the narrowest Play allowed (px), a planted fault]
  // …and the same during a contest (the last field: a running contest pushed in the snapshot), when those keys are used
  // most: the exchange the dock's keys showed narrowed the keyer until every label was cut at 1366×768.
  const LABEL_CASES = [[FLOOR, ['CQ', '73'], 60, null, false], [FHD, null, 97, null, false], [FLOOR, ['CQ', '73'], 60, null, true], [FHD, null, 97, null, true],
    [FLOOR, ['CQ', '73'], 60, '.ph-keyer-dock .vk-grid { max-width: 50% !important }', false]]
  for (const [sz, whole, minPlay, css, contest] of runs('scroll') ? LABEL_CASES : []) {
    const at = `Phone ${sz.name} 100${contest ? ' during a contest' : ''}${css ? ' (CONTROL: the slots squeezed)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, DEFAULT_MESSAGES)
    if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
    if (contest) {
      await p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify({ running: true, state: 'running', qsoCount: 0, sections: 0, points: 0, log: [], composingTextPhone: '1D WI', composingText: '1D WI' })} }), 1)`)
      await sleep(1000)
    }
    const ls = await p.evaluate(LABELS)
    const cut = (ls ?? []).filter((l) => l.cut && (!whole || whole.includes(l.text)))
    const narrow = (ls ?? []).filter((l) => l.play < minPlay)
    const line = (ls ?? []).map((l) => `${l.text} ${l.w}${l.cut ? ' cut' : ''} (Play ${l.play})`).join(' · ')
    if (css) labelControl = cut.length > 0 && narrow.length > 0
    else if (!ls || ls.length !== DEFAULT_MESSAGES.length) reds.push(`${at}: the dock's keyer shows ${ls?.length ?? 'no'} labels, not ${DEFAULT_MESSAGES.length}: check (f) proves nothing here`)
    else {
      if (cut.length) reds.push(`${at}: ${cut.length} voice keyer labels cut in the dock that must be whole: ${cut.map((l) => l.text).join(', ')}`)
      if (narrow.length) reds.push(`${at}: ${narrow.length} voice keyer Play buttons under ${minPlay} px: ${narrow.map((l) => `${l.text} ${l.play}`).join(', ')}`)
    }
    console.log(`radioframe: ${at}: keyer labels ${line}`)
    await p.close()
  }
  if (runs('scroll')) console.log(`radioframe: CONTROL — Phone at ${FLOOR.name} with the slots squeezed: ${labelControl ? 'CQ or 73 cut and Play narrowed (caught)' : 'NOT caught'}`)
  if (!labelControl) reds.push('the keyer slots squeezed cut neither CQ nor 73, or narrowed no Play: check (f) cannot fail')
  // (p) THE KEYER'S SLOTS SHOW THEIR STATE IN THE DOCK'S ROW: filled, empty and recording drawn unlike each other in shape,
  // and nothing in the dock or the strip moved by a recording. The control: the edge and the mark taken away.
  const SLOT_LOOKS = `(() => {
    const fr = document.querySelector('main.board-frame[data-frame="phone"]')
    const k = fr?.querySelector(':scope > .cockpit-txdock:not([data-fold="on"]) .ph-keyer-dock')
    if (!k) return null
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    const rgb = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data] }
    const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    let bg = k
    while (bg.parentElement && rgb(getComputedStyle(bg).backgroundColor)[3] < 255) bg = bg.parentElement
    const back = lum(getComputedStyle(bg).backgroundColor)
    const box = (el) => { const r = el?.getBoundingClientRect(); return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null }
    // The words of an element as drawn: its line box is taller than its letters, which are taken as 0.8 of the font size
    // about the line's middle (the line box reaches past a tight Play where no letter does).
    const ink = (el) => { if (!el || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') return null; const g = document.createRange(); g.selectNodeContents(el)
      const r = g.getBoundingClientRect(), b = el.getBoundingClientRect(), h = parseFloat(getComputedStyle(el).fontSize) * 0.8, m = (r.top + r.bottom) / 2
      return { l: r.left, t: m - h / 2, r: Math.min(r.right, b.right), b: m + h / 2 } }
    const meet = (a, b) => a && b && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5
    const slots = [...k.querySelectorAll('.vk-slot')].map((s) => {
      const play = s.querySelector('.vk-play'), st = s.querySelector('.vk-state'), m = ink(st), P = play.getBoundingClientRect()
      const edges = [[s, null], [s, '::after'], [play, null]].map(([e, q]) => [getComputedStyle(e, q), q])
        .filter(([c, q]) => !(q && c.content === 'none') && c.display !== 'none' && c.borderTopStyle !== 'none' && parseFloat(c.borderTopWidth) > 0).map(([c]) => c)
      return { f: s.querySelector('.vk-fkey').textContent, state: s.classList.contains('rec') ? 'recording' : s.classList.contains('has') ? 'filled' : 'empty',
        edge: edges.map((c) => c.borderTopStyle + ' ' + c.borderTopWidth).join('+') || 'none', mark: m ? st.textContent.trim() : 'none',
        out: !!m && (m.l < P.left - 0.5 || m.r > P.right + 0.5 || m.t < P.top - 0.5 || m.b > P.bottom + 0.5 || st.scrollWidth > st.clientWidth + 1),
        over: ['.vk-fkey', '.vk-label', '.vk-tools-handle'].filter((q) => meet(m, ink(s.querySelector(q)))),
        contrast: edges.length ? Math.min(...edges.map((c) => { const l = lum(c.borderTopColor); return (Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05) })) : 0,
        dim: (() => { let o = 1; for (let e = st; e && e !== k; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o })(),
        at: [P.left + P.width / 3, P.top + P.height / 2] }
    })
    return { slots, recorded: (globalThis.__recorded ?? []).length,
      save: (() => { const r = k.querySelector('.vk-tool.stop')?.getBoundingClientRect(); return r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null })(), still: { PTT: box(fr.querySelector('.ph-ptt')), Lock: box(fr.querySelector('.ph-lock')),
      'Stop TX': box(fr.querySelector(':scope > .cockpit-txstrip .op-btn.stop')), Tune: box([...fr.querySelectorAll(':scope > .cockpit-txstrip button')].find((b) => b.textContent.trim() === 'Tune')),
      'the dock': box(fr.querySelector(':scope > .cockpit-txdock')), 'the keyer': box(k) } }
  })()`
  const PLAIN_SLOTS_CSS = '.ph-keyer-dock .vk-slot::after, .ph-keyer-dock .vk-state { display: none !important }'
  const looksRuns = runs('matrix') && !process.env.RADIOFRAME_SIZES
  let looksControl = !looksRuns
  for (const [sz, theme, css, text] of !looksRuns ? [] : [[FLOOR, 'dark', null], [FLOOR, 'light', null], [FHD, 'dark', null], [FHD, 'light', null], [FLOOR, 'dark', null, 'larger'], [FLOOR, 'dark', PLAIN_SLOTS_CSS]]) {
    const at = `Phone ${sz.name} 100 ${theme}${text ? ', Text size Larger' : ''}, the keyer's slots${css ? ' (CONTROL: no edge and no mark)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, DEFAULT_MESSAGES.map((m) => (m.slot === 1 ? { ...m, file: '/tmp/probe-f1.wav' } : m)), { 'tempo-theme': theme, ...(text ? { 'nexus-text-size': text } : {}) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
    const local = []
    const press = async ([x, y]) => {
      await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
      await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
      await sleep(700)
    }
    const before = await p.evaluate(SLOT_LOOKS)
    if (before?.slots.length !== DEFAULT_MESSAGES.length) { reds.push(`${at}: the dock's row shows ${before?.slots.length ?? 'no'} slots: check (p) proves nothing here`); await p.close(); continue }
    const f3 = before.slots.find((s) => s.f === 'F3').at
    const holdEnter = async () => { for (let i = 0; i < 10; i++) { await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', autoRepeat: i > 0 }); await sleep(30) } }
    await press(f3)
    const during = await p.evaluate(SLOT_LOOKS)
    if (process.env.RADIOFRAME_SHOTS && !css) {
      const k = during.still['the keyer']
      const { data } = await p.call('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, k.x - 8), y: k.y - 50, width: k.w + 16, height: k.h + 58, scale: 2 } })
      await writeFile(join(process.env.RADIOFRAME_SHOTS, `slots-${sz.name}-${theme}${text ? '-larger' : ''}.png`), Buffer.from(data, 'base64'))
    }
    const rec = during.slots.filter((s) => s.state === 'recording').map((s) => s.f).join()
    if (rec !== 'F3') local.push(`${at}: a click on F3 set [${rec}] recording, not F3: check (p) proves nothing here`)
    const shape = (s) => `edge ${s.edge}, mark ${s.mark}`
    const drawn = (state) => [...new Set(during.slots.filter((s) => s.state === state).map(shape))]
    for (const state of ['filled', 'empty', 'recording']) if (drawn(state).length > 1) local.push(`${at}: the ${state} slots are not drawn alike (${drawn(state).join(' | ')})`)
    for (const [m, n] of [['filled', 'empty'], ['filled', 'recording'], ['empty', 'recording']]) {
      if (drawn(m)[0] === drawn(n)[0]) local.push(`${at}: ${m} and ${n} slots have one shape (${drawn(m)[0]})`)
    }
    for (const s of during.slots) {
      if (s.out) local.push(`${at}: ${s.f}'s mark "${s.mark}" is not whole in its Play`)
      if (s.over.length) local.push(`${at}: ${s.f}'s mark "${s.mark}" stands over its ${s.over.join(' and ')}`)
      if (s.state === 'recording' && s.dim < 1) local.push(`${at}: ${s.f} records and its words are dimmed (${s.dim})`)
      if (s.contrast < 3) local.push(`${at}: ${s.f}'s edge (${s.state}) has ${s.contrast.toFixed(2)}:1 contrast with the dock, not 3:1`)
    }
    await press(f3)
    await press(f3)
    await holdEnter()
    const again = await p.evaluate(SLOT_LOOKS)
    if (again.slots.filter((s) => s.state === 'recording').map((s) => s.f).join() !== 'F3' || again.recorded !== during.recorded) local.push(`${at}: presses on the recording F3 ended it or started it over (${again.recorded - during.recorded} more started)`)
    if (again.save) await press(again.save)
    await holdEnter()
    await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    const after = await p.evaluate(SLOT_LOOKS)
    if (after.slots.some((s) => s.state === 'recording') || after.recorded !== during.recorded) local.push(`${at}: ■ Stop & save did not end the recording, or an Enter held after it worked the key (${after.recorded - during.recorded} more started)`)
    for (const name of Object.keys(before.still)) {
      if (!before.still[name]) local.push(`${at}: ${name} not found: check (p) cannot say it stood still`)
      else for (const [when, q] of [['during', during], ['after', after]]) if (!same(before.still[name], q.still[name])) local.push(`${at}: ${name} moved ${when} a recording (${JSON.stringify(before.still[name])} → ${JSON.stringify(q.still[name])})`)
    }
    console.log(`radioframe: ${at}: ${['filled', 'empty', 'recording'].map((st) => `${st}: ${drawn(st).join(' | ')} (${during.slots.find((s) => s.state === st)?.contrast.toFixed(1)}:1)`).join(' · ')}; ${Object.entries(before.still).map(([n, r]) => `${n} ${r ? `${r.x.toFixed(1)},${r.y.toFixed(1)} ${r.w.toFixed(1)}×${r.h.toFixed(1)}` : 'MISSING'}`).join(', ')}`)
    if (css) looksControl = local.some((r) => /have one shape/.test(r))
    else reds.push(...local)
    await p.close()
  }
  console.log(`radioframe: CONTROL — the slots' edge and mark taken away: ${!looksRuns ? 'skipped in this part' : looksControl ? 'the states drawn alike (caught)' : 'NOT caught'}`)
  if (!looksControl) reds.push('the slots with no edge and no mark were found unlike: check (p) cannot fail')
  // (g) THE KEYER'S NOTES LEAVE EVERY SLOT IN REACH: with the contest exchange hint and the Flex DAX note both showing, at
  // the floor screen and Full HD, every slot's Play is whole inside the keyer's cell and the window, the topmost thing at
  // its centre, and a real click on it sends that slot; ■ Stop stays the transmit-control floor tall, whole and topmost;
  // the note's Got it is reachable; a note cut to an ellipsis carries its whole text as a title; and the notes moved
  // nothing else: PTT, Lock, Stop TX and the dock measured identical before and after. The DAX note is raised the real
  // way (a Flex over SmartSDR CAT, a message taken: F1), the contest hint by a running contest pushed in the snapshot.
  // The control: the keyer's notes and slots stacked in one column again (the layout before), which must red.
  const SLOT_MESSAGES = DEFAULT_MESSAGES.map((m) => ({ ...m, file: `/tmp/probe-f${m.slot}.wav` }))
  const FD_STATUS = { running: true, state: 'running', qsoCount: 0, sections: 0, points: 0, log: [], composingTextPhone: '1D WI', composingText: '1D WI' }
  const KEYER = `main.board-frame[data-frame="phone"] > .cockpit-txdock:not([data-fold="on"]) .ph-keyer-dock`
  const NOTE_GEO = `(() => {
    const k = document.querySelector(${JSON.stringify(KEYER)})
    if (!k) return null
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
    const reach = (e, at = e) => {
      if (!e) return { ok: false, why: 'absent' }
      const r = e.getBoundingClientRect()
      if (!(r.width > 0 && r.height > 0)) return { ok: false, why: 'no box' }
      for (let a = e.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a)
        if (cs.display === 'contents' || !/(hidden|auto|scroll|clip)/.test(cs.overflowX + cs.overflowY)) continue
        const q = a.getBoundingClientRect()
        if (r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5 || r.left < q.left - 0.5 || r.right > q.right + 0.5) return { ok: false, why: 'cut by ' + (a.className || a.tagName).toString().split(' ')[0] + ' (y ' + r.top.toFixed(1) + ' in ' + q.top.toFixed(1) + '..' + q.bottom.toFixed(1) + ')' }
      }
      if (r.top < -0.5 || r.left < -0.5 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) return { ok: false, why: 'outside the window' }
      const a = (at ?? e).getBoundingClientRect(), x = a.left + a.width / 2, y = a.top + a.height / 2
      const t = document.elementFromPoint(x, y)
      return t && (t === e || e.contains(t)) ? { ok: true, x, y } : { ok: false, why: 'covered by ' + (t ? (t.className || t.tagName).toString().split(' ')[0] : 'nothing') }
    }
    const notes = [...k.querySelectorAll('.vk-fd-hint, .vk-flex-dax-note')].map((n) => {
      const txt = n.querySelector('.vk-note-text') ?? n
      // The exchange in the contest hint: inside the note's box, not past its ellipsis.
      const ex = n.querySelector('strong')?.getBoundingClientRect(), nb = n.getBoundingClientRect()
      const exchange = ex ? (ex.left >= nb.left - 0.5 && ex.right <= nb.right + 0.5 && ex.width > 0) : null
      return { cls: n.className, exchange, right: n.getBoundingClientRect().right, shown: reach(n).ok || (n.getBoundingClientRect().height > 0 && reach(n).why === 'covered'), cut: txt.scrollWidth > txt.clientWidth + 1, title: n.getAttribute('title') || txt.getAttribute('title') || '' }
    })
    const stop = k.querySelector('.vk-stop')
    return {
      notes, fd: !!k.querySelector('.vk-fd-hint'), dax: !!k.querySelector('.vk-flex-dax-note'),
      slots: [...k.querySelectorAll('.vk-slot')].map((s) => ({ label: s.querySelector('.vk-label')?.textContent.trim(), play: reach(s.querySelector('.vk-play')) })),
      stop: { h: stop ? stop.getBoundingClientRect().height : 0, left: stop ? stop.getBoundingClientRect().left : 0, ...reach(stop) }, gotIt: reach(k.querySelector('.vk-flex-dax-note button')),
      ptt: box(document.querySelector('main.board-frame[data-frame="phone"] .ph-ptt')), lock: box(document.querySelector('main.board-frame[data-frame="phone"] .ph-lock')),
      stopTx: box(document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txstrip .op-btn.stop')), dock: box(document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock')),
      cell: box(k),
    }
  })()`
  // Every slot's Play clicked at its centre: each sends its slot, and no click records, opens the import's file chooser or
  // deletes (a delete shows the slot empty inside its Undo window).
  const clickSlots = async (p, geo, at) => {
    const out = []
    await p.evaluate(`(() => { globalThis.__played = []; globalThis.__recorded = []; globalThis.__chooser = 0
      if (!HTMLInputElement.prototype.__rfClick) { HTMLInputElement.prototype.__rfClick = HTMLInputElement.prototype.click
        HTMLInputElement.prototype.click = function () { if (this.type === 'file') { globalThis.__chooser++; return } return this.__rfClick() } }
      return 1 })()`)
    const want = []
    for (const s of geo.slots) {
      if (!s.play.ok) { out.push(`${at}: slot ${s.label}'s Play not in reach (${s.play.why})`); continue }
      want.push(s.label)
      await click(p, s.play.x, s.play.y)
      await sleep(120)
    }
    await click(p, 2, 2) // the pointer off the keyer, so no slot's tools stay open on hover
    const r = await p.evaluate(`({ played: [...(globalThis.__played ?? [])], recorded: [...(globalThis.__recorded ?? [])], chooser: globalThis.__chooser,
      has: document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot.has')}).length })`)
    const sent = r.played.map((n) => SLOT_MESSAGES.find((m) => m.slot === n)?.label)
    if (sent.join('|') !== want.join('|')) out.push(`${at}: clicking ${want.join(', ') || 'no slot'} at Play's centre sent ${sent.join(', ') || 'nothing'}`)
    if (r.recorded.length) out.push(`${at}: a click on Play started a recording (slots ${r.recorded.join(', ')})`)
    if (r.chooser) out.push(`${at}: a click on Play opened the import's file chooser (${r.chooser}×)`)
    if (r.has !== SLOT_MESSAGES.length) out.push(`${at}: ${SLOT_MESSAGES.length - r.has} recordings deleted by clicks on Play`)
    return { out, sent }
  }
  const click = async (p, x, y) => {
    await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  let notesControl = !KEYER_CHECKS, toolsControl = !KEYER_CHECKS
  // The tools as they were: opened over Play whenever the slot is pointed at, taking the pointer while unseen.
  // The tools as they were: in the slot's row over Play (right-anchored, beside ⋯), always taking the pointer.
  const TOOLS_CONTROL_CSS = `${KEYER} .vk-tools-pop { display: flex !important; position: absolute !important; right: 14px !important; top: 0 !important; bottom: 0 !important; opacity: 0.01 }`
  const NOTE_CONTROL_CSS = `${KEYER} .vk { display: flex !important; flex-direction: column-reverse !important; flex-wrap: nowrap !important; justify-content: space-between !important }
    ${KEYER} .vk-head { display: flex !important } ${KEYER} .vk-grid { order: 0 !important; flex: none !important }
    ${KEYER} :is(.vk-fd-hint, .vk-flex-dax-note) { flex: none !important; white-space: normal !important }`
  for (const [sz, css, ctl] of !KEYER_CHECKS ? [] : [[FLOOR, null, null], [FHD, null, null], [FLOOR, NOTE_CONTROL_CSS, 'notes'], [FHD, TOOLS_CONTROL_CSS, 'tools']]) {
    const at = `Phone ${sz.name} 100 with the keyer's notes${ctl === 'notes' ? ' (CONTROL: the notes and slots in one column)' : ctl === 'tools' ? ' (CONTROL: the tools over Play)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, SLOT_MESSAGES, { 'probe.settingsPatch': JSON.stringify({ rigModel: 2036, rigConn: 'serial', flexNativeCat: false }) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
    const local = []
    await p.evaluate(`(window.__push({ txEnabled: true, txAllowed: true }), 1)`)
    await sleep(600)
    // First without a note: every slot clicked at Play's centre.
    const bare = await p.evaluate(NOTE_GEO)
    const plain = bare ? await clickSlots(p, bare, `${at.replace(' with the keyer\'s notes', '')} (no note)`) : { out: [`${at}: no keyer in the dock's row: check (g) proves nothing here`], sent: [] }
    local.push(...plain.out)
    // F1 (a message taken) raises the DAX note; then the contest starts.
    await p.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 })
    await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 })
    await sleep(400)
    await p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify(FD_STATUS)} }), 1)`)
    await sleep(1000)
    const g = await p.evaluate(NOTE_GEO)
    // What the notes moved: the same page measured with the two notes taken out of the layout (a running contest moves
    // the dock's own parts, which is not the keyer's to answer for).
    await p.evaluate(`(() => { const s = document.createElement('style'); s.id = 'rf-no-notes'; s.textContent = '.vk-fd-hint, .vk-flex-dax-note { display: none !important }'; document.head.appendChild(s); return 1 })()`)
    await sleep(400)
    const g0 = await p.evaluate(NOTE_GEO)
    await p.evaluate(`(document.getElementById('rf-no-notes').remove(), 1)`)
    await sleep(400)
    if (!g0 || !g) local.push(`${at}: no keyer in the dock's row: check (g) proves nothing here`)
    else {
      if (!g.fd || !g.dax) local.push(`${at}: the notes did not show (contest hint ${g.fd}, DAX note ${g.dax}): check (g) proves nothing here`)
      const { out, sent } = await clickSlots(p, g, at)
      local.push(...out)
      // The handle: a real click at its centre (which opens the tools), then a second at the same point, on every slot.
      // Neither may record, import or delete: the tools open beside the handle, never under it.
      const handles = await p.evaluate(`[...document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})].map((s) => { const r = s.querySelector('.vk-tools').getBoundingClientRect(); return [s.querySelector('.vk-label')?.textContent.trim(), r.right - 7, r.top + r.height / 2] })`)
      await p.evaluate('(globalThis.__recorded = [], globalThis.__chooser = 0, 1)')
      for (const [label, x, y] of handles) {
        await click(p, x, y)
        await sleep(150)
        await click(p, x, y)
        await sleep(150)
        await click(p, 2, 2)
        await sleep(100)
      }
      const hr = await p.evaluate(`({ recorded: [...(globalThis.__recorded ?? [])], chooser: globalThis.__chooser, has: document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot.has')}).length })`)
      if (hr.recorded.length) local.push(`${at}: two clicks on a slot's handle started a recording (slots ${hr.recorded.join(', ')})`)
      if (hr.chooser) local.push(`${at}: two clicks on a slot's handle opened the import's file chooser (${hr.chooser}×)`)
      if (hr.has !== SLOT_MESSAGES.length) local.push(`${at}: two clicks on a slot's handle deleted ${SLOT_MESSAGES.length - hr.has} recordings`)
      const handleLine = `handles: ${handles.length} slots clicked twice at ⋯, ${hr.recorded.length} recorded, ${hr.chooser} choosers, ${SLOT_MESSAGES.length - hr.has} deleted`
      // The keyboard: Tab from a slot's Play reaches the next slot's tools and opens them; Esc folds them, the focus on
      // that slot's Play.
      // The keyboard: Tab from a slot's Play reaches the next slot's ⋯, which a focus does not open; Enter opens it and
      // Tab goes on into its tools; Esc puts the focus on Play and closes them. Then the paths that left them open: Enter
      // on ⋯ and Tab on to Play, or Shift+Tab back to the slot before; each closes them, and a real click at that Play's
      // centre plays it.
      const key = async (k, shift = false) => {
        const code = { Tab: 9, Enter: 13, Escape: 27 }[k]
        await p.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0, ...(k === 'Enter' ? { text: '\r' } : {}) })
        if (k === 'Enter') await p.call('Input.dispatchKeyEvent', { type: 'char', key: k, code: k, windowsVirtualKeyCode: code, text: '\r' })
        await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0 })
        await sleep(150)
      }
      const TOOLS = (i) => `(() => { const s = document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})[${i}]; const a = document.activeElement
        if (!s) return { open: false, onHandle: false, inPop: false, onPlay: false, gone: true }
        const pop = s.querySelector('.vk-tools-pop')
        return { open: !!pop && pop.getClientRects().length > 0 && getComputedStyle(pop).position === 'absolute', onHandle: a === s.querySelector('.vk-tools-handle'),
          inPop: !!a && !!pop && pop.contains(a), onPlay: a === s.querySelector('.vk-play'), play: (() => { const r = s.querySelector('.vk-play').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })() } })()`
      const kb = {}
      await p.evaluate(`(document.querySelector(${JSON.stringify(KEYER + ' .vk-slot .vk-play')}).focus({ preventScroll: true }), 1)`)
      await key('Tab')
      kb.tabbed = await p.evaluate(TOOLS(1))
      await key('Enter')
      kb.entered = await p.evaluate(TOOLS(1))
      await key('Tab')
      kb.intoTools = await p.evaluate(TOOLS(1))
      await key('Escape')
      kb.escaped = await p.evaluate(TOOLS(1))
      if (!kb.tabbed.onHandle || kb.tabbed.open) local.push(`${at}: Tab from a slot's Play did not reach the next slot's ⋯ closed (on ⋯ ${kb.tabbed.onHandle}, open ${kb.tabbed.open})`)
      if (!kb.entered.open) local.push(`${at}: Enter on ⋯ did not open the tools`)
      if (!kb.intoTools.inPop || !kb.intoTools.open) local.push(`${at}: Tab after Enter on ⋯ did not go into the open tools (in them ${kb.intoTools.inPop}, open ${kb.intoTools.open})`)
      if (!kb.escaped.onPlay || kb.escaped.open) local.push(`${at}: Esc did not close the tools onto Play (on Play ${kb.escaped.onPlay}, open ${kb.escaped.open})`)
      // Enter on ⋯, then the focus out of the tools: forward through them to Play, or back to the slot before.
      const away = []
      for (const [how, moves, target] of [['Tab on to Play', [['Tab'], ['Tab'], ['Tab'], ['Tab']], 2], ['Shift+Tab back', [['Tab', true]], 1]]) {
        await p.evaluate(`(document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})[2].querySelector('.vk-tools-handle').focus({ preventScroll: true }), 1)`)
        await key('Enter')
        const opened = (await p.evaluate(TOOLS(2))).open
        for (const [k, sh] of moves) await key(k, sh)
        const t2 = await p.evaluate(TOOLS(2)), tt = await p.evaluate(TOOLS(target))
        await p.evaluate('(globalThis.__played = [], globalThis.__recorded = [], globalThis.__chooser = 0, 1)')
        const has0 = await p.evaluate(`document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot.has')}).length`)
        await click(p, tt.play[0], tt.play[1])
        await sleep(150)
        const r = await p.evaluate(`({ played: [...globalThis.__played], recorded: globalThis.__recorded.length, chooser: globalThis.__chooser, has: document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot.has')}).length })`)
        const want = SLOT_MESSAGES[target].slot
        if (!opened) local.push(`${at}: ${how}: Enter on ⋯ did not open the tools`)
        if (t2.open) local.push(`${at}: ${how}: the tools stayed open with the focus out of them`)
        if (r.played.join() !== String(want) || r.recorded || r.chooser || r.has !== has0) local.push(`${at}: ${how}, then a click at ${SLOT_MESSAGES[target].label}'s Play: played ${JSON.stringify(r.played)}, ${r.recorded} recorded, ${r.chooser} choosers, ${has0 - r.has} deleted`)
        away.push(`${how}: open ${opened} → ${t2.open ? 'still open' : 'closed'}, Play click sent ${r.played.join(',') || 'nothing'}`)
      }
      kb.away = away.join('; ')
      if (g.slots.length !== SLOT_MESSAGES.length) local.push(`${at}: ${g.slots.length} slots in the dock's keyer, not ${SLOT_MESSAGES.length}`)
      if (!g.stop.ok || g.stop.h < 35.5) local.push(`${at}: the keyer's ■ Stop ${g.stop.ok ? `${g.stop.h.toFixed(1)} px tall` : `not in reach (${g.stop.why})`}`)
      if (g.dax && !g.gotIt.ok) local.push(`${at}: the DAX note's Got it not in reach (${g.gotIt.why})`)
      for (const n of g.notes) {
        if (!n.shown) local.push(`${at}: ${n.cls} not shown in the cell`)
        if (n.cut && !n.title) local.push(`${at}: ${n.cls} cut with no title carrying its text`)
        if (n.exchange === false) local.push(`${at}: the contest hint's exchange is cut (past the line's end)`)
        if (n.right > g.stop.left + 0.5) local.push(`${at}: ${n.cls} stands right of the keyer's ■ Stop, which ends the line`)
      }
      for (const k of ['ptt', 'lock', 'stopTx', 'dock']) {
        const a = g0[k], b = g[k]
        if (!a || !b || Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || Math.abs(a.w - b.w) > 0.5 || Math.abs(a.h - b.h) > 0.5) local.push(`${at}: ${k} moved when the notes showed (${JSON.stringify(a)} → ${JSON.stringify(b)})`)
      }
      console.log(`radioframe: ${at}: ${handleLine}`)
      console.log(`radioframe: ${at}: no note: sent ${plain.sent.join(',')}; keyboard: Tab → ⋯ ${kb.tabbed.onHandle} (open ${kb.tabbed.open}), Enter → open ${kb.entered.open}, Tab → in the tools ${kb.intoTools.inPop}, Esc → on Play ${kb.escaped.onPlay} (open ${kb.escaped.open}); ${kb.away}`)
      console.log(`radioframe: ${at}: cell y ${g.cell.y.toFixed(1)} h ${g.cell.h.toFixed(1)}, Play ${g.slots.map((s) => `${s.label} ${s.play.ok ? 'ok' : s.play.why}`).join(' · ')}; sent ${sent.join(',')}; Stop ${g.stop.h.toFixed(1)} px ${g.stop.ok ? 'ok' : g.stop.why}; Got it ${g.gotIt.ok ? 'ok' : g.gotIt.why}; notes ${g.notes.map((n) => `${n.cls}${n.cut ? ' cut' : ''}${n.title ? ' +title' : ''}`).join(', ')}; dock h ${g0.dock?.h.toFixed(1)}→${g.dock?.h.toFixed(1)}`)
    }
    if (ctl === 'notes') notesControl = local.some((r) => /not in reach|sent /.test(r))
    else if (ctl === 'tools') toolsControl = local.some((r) => /Play not in reach|sent |recording|chooser|deleted/.test(r))
    else reds.push(...local)
    await p.close()
  }
  console.log(`radioframe: CONTROL — the keyer's notes and slots in one column: ${!KEYER_CHECKS ? 'skipped in this part' : notesControl ? 'a slot out of reach (caught)' : 'NOT caught'}`)
  if (!notesControl) reds.push("the keyer's notes stacked over the slots left every slot in reach: check (g) cannot fail")
  console.log(`radioframe: CONTROL — the slot's tools opened over Play on pointing: ${!KEYER_CHECKS ? 'skipped in this part' : toolsControl ? 'a click missed Play (caught)' : 'NOT caught'}`)
  if (!toolsControl) reds.push("the slot's tools over Play left every Play clickable: check (g) cannot fail")
  // (j) A SLIDE ACROSS THE KEYER OPENS NOTHING: from each slot's ⋯ handle the pointer slides left, 6 px a step, to the
  // centre of every slot's Play to its left, and clicks there, at the floor screen and Full HD, in five states of the
  // dock's row (no note; the DAX note up; a contest running; the keyer folded and opened again; the contest paused).
  // Every click plays the slot aimed at, and none records, opens the import's chooser or deletes. Opened on hover, the
  // tools reached 114 px left over the next slot's Play, and the click cleared My Call or imported. The control: the
  // tools opened on hover again.
  const slideCheck = async (p, at) => {
    const out = []
    const geo = await p.evaluate(`[...document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})].map((s) => { const t = s.querySelector('.vk-tools').getBoundingClientRect(), b = s.querySelector('.vk-play').getBoundingClientRect(); return { label: s.querySelector('.vk-label')?.textContent.trim(), hx: t.right - 7, hy: t.top + t.height / 2, px: b.left + b.width / 2, py: b.top + b.height / 2 } })`)
    if (geo.length !== SLOT_MESSAGES.length) return [`${at}: ${geo.length} slots in the dock's keyer: check (j) proves nothing here`]
    await p.evaluate('(globalThis.__played = [], globalThis.__recorded = [], globalThis.__chooser = 0, 1)')
    let pairs = 0, wrong = []
    for (let k = 1; k < geo.length; k++) {
      for (let j = 0; j < k; j++) {
        const from = geo[k], to = geo[j]
        const steps = Math.max(1, Math.ceil((from.hx - to.px) / 6))
        for (let i = 0; i <= steps; i++) {
          const x = from.hx + ((to.px - from.hx) * i) / steps, y = from.hy + ((to.py - from.hy) * i) / steps
          await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        }
        await sleep(60)
        const before = (await p.evaluate('globalThis.__played.length'))
        await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: to.px, y: to.py, button: 'left', clickCount: 1 })
        await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.px, y: to.py, button: 'left', clickCount: 1 })
        await sleep(100)
        const got = await p.evaluate(`globalThis.__played.slice(${before})`)
        const want = SLOT_MESSAGES[j].slot
        if (got.length !== 1 || got[0] !== want) wrong.push(`${from.label}→${to.label} sent ${got.map((n) => SLOT_MESSAGES.find((m) => m.slot === n)?.label).join(',') || 'nothing'}`)
        pairs++
      }
    }
    await click(p, 2, 2)
    const r = await p.evaluate(`({ recorded: [...(globalThis.__recorded ?? [])], chooser: globalThis.__chooser, has: document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot.has')}).length })`)
    if (wrong.length) out.push(`${at}: ${wrong.length} of ${pairs} slides missed the Play aimed at: ${wrong.slice(0, 6).join(' · ')}`)
    if (r.recorded.length) out.push(`${at}: a slide and click started a recording (slots ${r.recorded.join(', ')})`)
    if (r.chooser) out.push(`${at}: a slide and click opened the import's file chooser (${r.chooser}×)`)
    if (r.has !== SLOT_MESSAGES.length) out.push(`${at}: slides and clicks deleted ${SLOT_MESSAGES.length - r.has} recordings`)
    console.log(`radioframe: ${at}: ${pairs} slides, ${pairs - wrong.length} played the slot aimed at, ${r.recorded.length} recorded, ${r.chooser} choosers, ${SLOT_MESSAGES.length - r.has} deleted`)
    return out
  }
  let slideControl = !KEYER_CHECKS
  const SLIDE_CONTROL_CSS = `${KEYER} .vk-tools:hover .vk-tools-pop { display: flex !important; position: absolute !important; right: 14px !important; top: 0 !important; bottom: 0 !important }`
  for (const [sz, css] of !KEYER_CHECKS ? [] : [[FLOOR, null], [FHD, null], [FLOOR, SLIDE_CONTROL_CSS]]) {
    const base = `Phone ${sz.name} 100${css ? ' (CONTROL: the tools open on hover)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, SLOT_MESSAGES, { 'probe.settingsPatch': JSON.stringify({ rigModel: 2036, rigConn: 'serial', flexNativeCat: false }) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${base}: the screen never drew its frame`); await p.close(); continue }
    const local = []
    await p.evaluate(`(window.__push({ txEnabled: true, txAllowed: true }), 1)`)
    await sleep(600)
    const STATES = [
      ['no note', null],
      ['the DAX note up', async () => { await p.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 }); await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 }) }],
      ['a contest running', () => p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify(FD_STATUS)} }), 1)`)],
      ['the keyer folded and opened again', async () => {
        const ok = await p.evaluate(`(() => { const b = () => document.querySelector('main.board-frame[data-frame="phone"] .ph-keyer-fold'); if (!b()) return 0; b().click(); return new Promise((r) => setTimeout(() => { b()?.click(); r(b() ? 1 : 0) }, 400)) })()`)
        if (!ok) local.push(`${base}: no keyer fold button to fold the keyer with: that state of check (j) proves nothing`)
      }],
      ['the contest paused', () => p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify({ ...FD_STATUS, running: false, state: 'paused' })} }), 1)`)],
    ]
    for (const [state, enter] of css ? STATES.slice(0, 1) : STATES) {
      if (enter) await enter()
      await sleep(800)
      local.push(...(await slideCheck(p, `${base}, ${state}`)))
    }
    if (css) slideControl = local.some((r) => /missed|recording|chooser|deleted/.test(r))
    else reds.push(...local)
    await p.close()
  }
  console.log(`radioframe: CONTROL — the slot's tools opened on hover: ${!KEYER_CHECKS ? 'skipped in this part' : slideControl ? 'a slide and click missed Play (caught)' : 'NOT caught'}`)
  if (!slideControl) reds.push("the tools opened on hover left every slide's click on its Play: check (j) cannot fail")
  // (k) A SLOT'S OPEN TOOLS COVER NO PLAY: every slot's tools opened by a real click on its ⋯ (in the dock's row; stacked
  // or folded they stand beside Play, always open) stand clear of every slot's Play, of PTT, Lock, Stop TX, the keyer's
  // ■ Stop, the ESM switch, the keyer's line (its hint and notes), the open log form and the log cell's controls (the
  // box's bridge to ⋯ counted with it), and each tool is whole in the window and the topmost thing at its centre;
  // and while a slot records, its open ■ Stop & save covers no Play and no other slot's ⋯. At the floor screen and
  // Full HD in the five row states, and stacked or folded at 514×342, 400×457, 731×411 and 910×512. Open beside the
  // slot, the tools reached over two Plays, and each path that left them open ate a click. The control: the tools
  // opened in the slot's row again.
  const OPEN_GEO = (i) => `(() => {
    const fr = document.querySelector('main.board-frame[data-frame="phone"]')
    const slots = [...fr.querySelectorAll(':scope > .cockpit-txdock .vk-slot')].filter((s) => s.getClientRects().length > 0)
    const s = slots[${i}]
    if (!s) return null
    s.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height } }
    const meet = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5
    const tools = [...s.querySelectorAll('.vk-tool')].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')
    const pop = s.querySelector('.vk-tools-pop')
    const box = pop && getComputedStyle(pop).position === 'absolute' && pop.getClientRects().length ? r(pop) : null
    // The bridge to ⋯ (the box's ::after, drawn when the box opens left of the log form) takes the pointer too.
    const ba = pop && getComputedStyle(pop, '::after')
    const bw = ba && ba.content !== 'none' ? parseFloat(ba.width) || 0 : 0, bh = ba && ba.content !== 'none' ? parseFloat(ba.height) || 0 : 0
    const k = box && pop.offsetWidth ? box.w / pop.offsetWidth : 1
    // Placed by its right offset from the box's padding edge (it reaches into the box under the corner).
    const bR = box && ba ? box.r - ((parseFloat(getComputedStyle(pop).borderRightWidth) || 0) + (parseFloat(ba.right) || 0)) * k : 0
    const bridge = box && bw > 0.5 && bh > 0.5 && bR > box.r + 0.5 ? { l: bR - bw * k, t: box.b - bh * k, r: bR, b: box.b } : null
    const shapes = box ? [box, ...(bridge ? [bridge] : [])] : tools.map(r)
    // The log form, open over the dock's top edge (a contest pins it), and every control of the log's cell: what of it
    // can be seen (a control in the form is cut at the form's edge, which scrolls the rest).
    const logCell = fr.querySelector(':scope > .cockpit-txdock .radio-dock-log')
    const form = logCell?.getAttribute('data-form') === 'open' ? logCell.querySelector(':scope > .radio-dock-form') : null
    const fb = form && getComputedStyle(form).position === 'absolute' && form.getClientRects().length ? r(form) : null
    const cut = (e) => { const q = r(e); if (!fb || !form.contains(e)) return q; const c = { l: Math.max(q.l, fb.l), t: Math.max(q.t, fb.t), r: Math.min(q.r, fb.r), b: Math.min(q.b, fb.b) }; return c.r - c.l > 0.5 && c.b - c.t > 0.5 ? c : null }
    const logCtl = [...(logCell?.querySelectorAll('button, input, select, textarea, [role="button"]') ?? [])].filter((e) => e.getClientRects().length > 0 && !e.closest('[hidden]'))
      .map((e) => ["the log's " + (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || e.className.split(' ')[0]).trim().slice(0, 24), e, cut(e)]).filter(([, , q]) => q)
    const guard = [...slots.map((x, j) => ['Play ' + (x.querySelector('.vk-label')?.textContent.trim() ?? j), x.querySelector('.vk-play')]),
      ...slots.filter((x) => x !== s).map((x, j) => ['⋯ of ' + (x.querySelector('.vk-label')?.textContent.trim() ?? j), x.querySelector('.vk-tools-handle')]),
      ['PTT', fr.querySelector('.ph-ptt')], ['Lock', fr.querySelector('.ph-lock')], ['Stop TX', fr.querySelector(':scope > .cockpit-txstrip .op-btn.stop')],
      ["the keyer's ■ Stop", s.closest('.vk')?.querySelector('.vk-stop')], ['the ESM switch', [...fr.querySelectorAll('.esm-switch')].find((e) => e.getClientRects().length > 0)],
      ...[...(s.closest('.vk')?.querySelectorAll('.vk-hint, .vk-fd-hint, .vk-flex-dax-note') ?? [])].map((e) => [e.className.split(' ')[0], e]),
      ...[...fr.querySelectorAll(':scope > .cockpit-txstrip, :scope > .cockpit-txdock .cockpit-txdock-keep')].flatMap((q) => [...q.querySelectorAll('button, input, select, textarea, [role="button"]')])
        .filter((e) => !e.closest('.vk-slot')).map((e) => ["the strip's " + (e.getAttribute('aria-label') || e.textContent || e.className).trim().replace(/\s+/g, ' ').slice(0, 24) + ' (' + e.className.split(' ')[0] + ')', e])]
      .filter(([, e]) => e && e.getClientRects().length > 0)
    const hits = [...guard.filter(([, e]) => shapes.some((sh) => meet(sh, r(e)))).map(([n]) => n),
      ...(fb && shapes.some((sh) => meet(sh, fb)) ? ['the open log form'] : []),
      ...logCtl.filter(([, , q]) => shapes.some((sh) => meet(sh, q))).map(([n]) => n)]
    const outWin = shapes.some((sh) => sh.l < -0.5 || sh.t < -0.5 || sh.r > innerWidth + 0.5 || sh.b > innerHeight + 0.5)
    const buried = tools.filter((e) => { const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !(t && (t === e || e.contains(t))) }).map((e) => e.textContent.trim())
    const h = s.querySelector('.vk-tools-handle')
    const hb = h && h.getClientRects().length ? r(h) : null
    return { label: s.querySelector('.vk-label')?.textContent.trim(), n: slots.length, open: !!box, tools: tools.length, hits, buried, outWin, shifted: !!bridge, form: !!fb, handle: hb && [hb.l + hb.w / 2, hb.t + hb.h / 2] }
  })()`
  const toolsGeo = async (p, at, withRec, clickRec) => {
    const out = [], shifted = []
    const n = (await p.evaluate(OPEN_GEO(0)))?.n ?? 0
    if (!n) return [`${at}: no slots in the dock's keyer: check (k) proves nothing here`]
    let opened = 0
    for (let i = 0; i < n; i++) {
      const g0 = await p.evaluate(OPEN_GEO(i))
      if (g0.handle) { await click(p, g0.handle[0], g0.handle[1]); await sleep(150) }
      const g = await p.evaluate(OPEN_GEO(i))
      if (g0.handle && !g.open) out.push(`${at}: ${g.label}'s ⋯ did not open its tools`)
      if (g.open) opened++
      if (!g.tools) out.push(`${at}: ${g.label}: no tool shown: check (k) proves nothing here`)
      if (g.hits.length) out.push(`${at}: ${g.label}'s open tools cover ${g.hits.join(', ')}`)
      if (g.buried.length) out.push(`${at}: ${g.label}'s open tools ${g.buried.join(' ')} are not the topmost thing at their centre`)
      if (g.outWin) out.push(`${at}: ${g.label}'s open tools are not whole in the window`)
      if (g.shifted) shifted.push(g.label)
      if (g0.handle && g.open) { await click(p, g0.handle[0], g0.handle[1]); await sleep(120) }
    }
    let rec = ''
    if (withRec) {
      const g0 = await p.evaluate(OPEN_GEO(2))
      await click(p, g0.handle[0], g0.handle[1]); await sleep(150)
      const recBtn = await p.evaluate(`(() => { const s = [...document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})][2]; const b = s.querySelector('.vk-tool').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
      await click(p, recBtn[0], recBtn[1]); await sleep(300)
      await click(p, 2, 2); await sleep(150)
      const g = await p.evaluate(OPEN_GEO(2))
      rec = `recording ${g.label}: ${g.open ? 'Stop & save open' : 'NOT open'}, covers ${g.hits.join(', ') || 'nothing'}`
      if (!g.open) out.push(`${at}: while ${g.label} records its ■ Stop & save is not shown`)
      if (g.hits.length) out.push(`${at}: while ${g.label} records its ■ Stop & save covers ${g.hits.join(', ')}`)
      const stop = await p.evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})][2].querySelector('.vk-tool.stop')?.getBoundingClientRect(); return b ? [b.left + b.width / 2, b.top + b.height / 2] : null })()`)
      if (stop) { await click(p, stop[0], stop[1]); await sleep(300) }
    }
    // Stacked or folded, a real click at CQ's ● (CQ brought into view as above) records CQ and writes nothing else: it
    // landed on the parked strip's Split toggle when the frame's scroll padding left CQ under the strip (a CAT write).
    if (clickRec) {
      await p.evaluate(OPEN_GEO(0))
      await sleep(150)
      const before = await p.evaluate(`({ rec: (globalThis.__recorded ?? []).length, split: (globalThis.__split ?? []).length, ptt: (globalThis.__ptt ?? []).length })`)
      const dot = await p.evaluate(`(() => { const s = [...document.querySelectorAll('main.board-frame[data-frame="phone"] > .cockpit-txdock .vk-slot')].filter((x) => x.getClientRects().length > 0)[0]; const b = s?.querySelector('.vk-tool')?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2, t: s.querySelector('.vk-tool').textContent.trim() } : null })()`)
      if (!dot) out.push(`${at}: CQ has no ● to click: the click check proves nothing here`)
      else {
        await click(p, dot.x, dot.y); await sleep(300)
        // The record call carries no slot (the keyer saves the take to the slot on Stop & save): CQ's own row says it records.
        const after = await p.evaluate(`({ rec: (globalThis.__recorded ?? []).length - ${before.rec}, split: (globalThis.__split ?? []).slice(${before.split}), ptt: (globalThis.__ptt ?? []).slice(${before.ptt}), recording: [...document.querySelectorAll('main.board-frame[data-frame="phone"] > .cockpit-txdock .vk-slot.rec .vk-label')].map((e) => e.textContent.trim()) })`)
        rec = `a click at CQ's ${dot.t} (${Math.round(dot.x)},${Math.round(dot.y)}): ${after.rec} record calls, recording [${after.recording}], Split writes [${after.split}], PTT [${after.ptt}]`
        if (after.rec !== 1 || after.recording.join() !== 'CQ') out.push(`${at}: a real click at CQ's ${dot.t} did not record CQ (${after.rec} record calls, recording [${after.recording}])`)
        if (after.split.length) out.push(`${at}: a real click at CQ's ${dot.t} wrote Split (${after.split.join(', ')}): it landed on the strip`)
        if (after.ptt.length) out.push(`${at}: a real click at CQ's ${dot.t} keyed PTT`)
        const stop = await p.evaluate(`(() => { const b = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock .vk-slot .vk-tool.stop')?.getBoundingClientRect(); return b ? [b.left + b.width / 2, b.top + b.height / 2] : null })()`)
        if (stop) { await click(p, stop[0], stop[1]); await sleep(300) }
      }
    }
    console.log(`radioframe: ${at}: ${n} slots' tools ${opened ? `opened by ⋯ (${opened})` : 'beside Play'}; ${out.length ? out.length + ' problems: ' + out.slice(0, 2).map((o) => o.slice(at.length + 2)).join(' · ') : 'none covers a Play, a transmit control, the keyer line or the log form'}${shifted.length ? `; left of the log form: ${shifted.join(', ')}` : ''}${rec ? '; ' + rec : ''}`)
    return out
  }
  // The pointer's way from a slot's ⋯ to each of its open tools (●, ⤓, ✕), with real mouse moves 3 px a step: up from
  // ⋯ to just under the slot's top, along it to the tool, up onto the tool. The tools must stay open all the way (a
  // mouse leaving them closes them) and the tool must be what the pointer is on at the end. Where the box opens left
  // of the log form, the way runs through the bridge in the gap under the form's foot.
  const PATH_AT = (i) => `(() => {
    const s = [...document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})].filter((x) => x.getClientRects().length > 0)[${i}]
    if (!s) return null
    const h = s.querySelector('.vk-tools-handle').getBoundingClientRect(), sl = s.getBoundingClientRect()
    return { label: s.querySelector('.vk-label')?.textContent.trim(), hx: h.left + h.width / 2, hy: h.top + h.height / 2, top: sl.top,
      tools: [...s.querySelectorAll('.vk-tool')].filter((e) => e.getClientRects().length > 0).map((e) => { const b = e.getBoundingClientRect(); return [e.textContent.trim(), b.left + b.width / 2, b.top + b.height / 2] }) }
  })()`
  const pathCheck = async (p, at) => {
    const out = []
    const move = (x, y) => p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    const isOpen = (i) => p.evaluate(`!![...document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')})].filter((x) => x.getClientRects().length > 0)[${i}]?.querySelector('.vk-tools.open')`)
    const n = await p.evaluate(`document.querySelectorAll(${JSON.stringify(KEYER + ' .vk-slot')}).length`)
    let walked = 0
    for (let i = 0; i < n; i++) {
      const g0 = await p.evaluate(PATH_AT(i))
      if (!g0) continue
      await click(p, g0.hx, g0.hy); await sleep(150)
      if (!(await isOpen(i))) { out.push(`${at}: ${g0.label}'s ⋯ did not open its tools: the path check proves nothing here`); continue }
      const g = await p.evaluate(PATH_AT(i))
      for (const [name, tx, ty] of g.tools) {
        const way = [[g.hx, g.hy]]
        const yl = g.top - 3
        for (let y = g.hy; y > yl; y -= 3) way.push([g.hx, y])
        way.push([g.hx, yl])
        for (let x = g.hx; Math.abs(x - tx) > 3; x += tx < x ? -3 : 3) way.push([x, yl])
        way.push([tx, yl])
        for (let y = yl; Math.abs(y - ty) > 3; y += ty < y ? -3 : 3) way.push([tx, y])
        way.push([tx, ty])
        let lost = null
        for (const [x, y] of way) {
          await move(x, y)
          if (!(await isOpen(i))) { lost = [Math.round(x), Math.round(y)]; break }
        }
        const on = lost ? false : await p.evaluate(`(() => { const t = document.elementFromPoint(${tx}, ${ty}); return !!t?.closest('.vk-tool') && t.closest('.vk-tool').textContent.trim() === ${JSON.stringify(name)} })()`)
        if (lost) out.push(`${at}: on the way from ${g.label}'s ⋯ to ${name} the tools closed at ${lost.join(',')}`)
        else if (!on) out.push(`${at}: at the end of the way from ${g.label}'s ⋯ the pointer is not on ${name}`)
        else walked++
        if (lost) { await click(p, g.hx, g.hy); await sleep(150) }
        else for (const [x, y] of way.slice().reverse()) await move(x, y)
      }
      if (await isOpen(i)) { await click(p, g.hx, g.hy); await sleep(120) }
    }
    console.log(`radioframe: ${at}: the way from ⋯ to each tool: ${walked} walked open${out.length ? `, ${out.length} problems: ${out.slice(0, 2).map((o) => o.slice(at.length + 2)).join(' · ')}` : ''}`)
    return out
  }
  let geoControl = !KEYER_CHECKS, stripControl = !KEYER_CHECKS
  const GEO_CONTROL_CSS = `${KEYER} .vk-tools.open .vk-tools-pop { right: 14px !important; top: 0 !important; bottom: 0 !important }`
  // The second control: a folded slot's reveal counting the strip at the frame's foot again, as the frame's padding does
  // for the head (the strip stands at one edge at a time), which left a slot brought into view under the strip parked at
  // the top at 514×342 (radioScreen.css, the folded slots' scroll margin).
  // The TX-state caption at its words' own width too, as a guard only: 514×342 is the xs tier, where the caption's floor
  // (`--txstrip-state-floor`) is already 0, so this clause changes nothing there today. Were that floor ever to reach xs,
  // the caption at 14em would stand where Split stands, the buried tools would lie under words rather than a strip control
  // and the control's "cover the strip" row could not fire; the fault planted is the scroll margin's.
  const STRIP_CONTROL_CSS = `main.board-frame[data-frame="phone"] .ph-keyer-dock :is(.vk-slot, .vk-slot button) { scroll-margin-bottom: 0 !important } .cockpit-txstrip-state { min-width: 0 !important }`
  const W1280 = offMatrix(1280, 720)
  for (const [sz, css] of !KEYER_CHECKS ? [] : [[FLOOR, null], [FHD, null], [W1280, null], ...SIZES.slice(0, 4).map(([z]) => [z, null]), [FLOOR, GEO_CONTROL_CSS], [SIZES[0][0], STRIP_CONTROL_CSS]]) {
    const base = `Phone ${sz.name} 100${css === GEO_CONTROL_CSS ? ' (CONTROL: the tools open in the slot row)' : css ? ' (CONTROL: a slot reveal counts the strip at the foot)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, SLOT_MESSAGES, { 'probe.settingsPatch': JSON.stringify({ rigModel: 2036, rigConn: 'serial', flexNativeCat: false, contestEsmPhone: true }) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${base}: the screen never drew its frame`); await p.close(); continue }
    const local = []
    await p.evaluate(`(window.__push({ txEnabled: true, txAllowed: true }), 1)`)
    await sleep(600)
    const row = await p.evaluate(`(() => { const d = document.querySelector('main.board-frame[data-frame="phone"] > .cockpit-txdock'); return !!d && d.getAttribute('data-fold') !== 'on' && !d.classList.contains('radio-dock-stack') })()`)
    const STATES = [
      ['no note', null],
      ['the DAX note up', async () => { await p.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 }); await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 }) }],
      ['a contest running', () => p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify(FD_STATUS)} }), 1)`)],
      ['the keyer folded and opened again', () => p.evaluate(`(() => { const b = () => document.querySelector('main.board-frame[data-frame="phone"] .ph-keyer-fold'); if (!b()) return 0; b().click(); return new Promise((r) => setTimeout(() => { b()?.click(); r(1) }, 400)) })()`)],
      ['the contest paused', () => p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify({ ...FD_STATUS, running: false, state: 'paused' })} }), 1)`)],
    ]
    for (const [state, enter] of css === GEO_CONTROL_CSS ? STATES.slice(0, 1) : row ? STATES : [STATES[0], STATES[2]]) {
      if (enter) await enter()
      await sleep(800)
      local.push(...(await toolsGeo(p, `${base}${row ? '' : ' (stacked or folded)'}, ${state}`, row && !css && state === 'a contest running', !row && state === 'a contest running')))
      if (row && !css && state === 'a contest running' && [FLOOR, FHD, W1280].includes(sz)) local.push(...(await pathCheck(p, `${base}, ${state}`)))
    }
    if (css === GEO_CONTROL_CSS) geoControl = local.some((r) => /cover/.test(r))
    else if (css) stripControl = ['cover the strip', 'not the topmost', 'did not record'].every((w) => local.some((r) => r.includes(w)))
    else reds.push(...local)
    await p.close()
  }
  console.log(`radioframe: CONTROL — the tools opened in the slot's row: ${!KEYER_CHECKS ? 'skipped in this part' : geoControl ? 'a Play covered (caught)' : 'NOT caught'}`)
  if (!geoControl) reds.push("the tools opened in the slot's row covered no Play: check (k) cannot fail")
  console.log(`radioframe: CONTROL — the slot's reveal counting the strip at the foot: ${!KEYER_CHECKS ? 'skipped in this part' : stripControl ? 'CQ under the strip, its tools buried and ● not recording (caught)' : 'NOT caught'}`)
  if (!stripControl) reds.push("the slot's reveal counting the strip at the foot left CQ's tools clear: check (k)'s strip and click rows cannot fail")
  // The way's control: the box left of the log form with no bridge to ⋯ must close on the way from ⋯ to a tool.
  if (KEYER_CHECKS) {
    const p = await openPage('phone', '.ph-ptt', [FLOOR, '100'], `${KEYER} .vk-tools-pop::after { content: none !important }`, SLOT_MESSAGES)
    let pathControl = false
    if (p.ok) {
      await p.evaluate(`(window.__push({ txEnabled: true, txAllowed: true }, { fieldDay: ${JSON.stringify(FD_STATUS)} }), 1)`)
      await sleep(800)
      pathControl = (await pathCheck(p, `Phone ${FLOOR.name} 100 (CONTROL: no bridge to ⋯)`)).some((r) => /closed/.test(r))
    }
    await p.close()
    console.log(`radioframe: CONTROL — the box left of the log form with no bridge: ${pathControl ? 'the tools closed on the way (caught)' : 'NOT caught'}`)
    if (!pathControl) reds.push("the box with no bridge to ⋯ kept the tools open on the way: the way check in (k) cannot fail")
  }
  // (l) A HEAD CONTROL REVEALED WITHOUT TAB STANDS CLEAR OF THE STRIP: every focusable control of the head (before the
  // strip: the radio line's mode, VFO, RIT, tune, the scope), from the frame's top and from its end, brought into view by a
  // native focus() and by the layout contract's reveal (focus with preventScroll, then scrollIntoView nearest): two frames
  // later the centre of what can be seen of it is never under the strip or the keep row. Phone and CW, plain and with a
  // contest running, at 514×342, 400×457, 731×411, 910×512 and 780×438 at 175 %. Each is a CAT write on Enter or Space.
  // Real Tab is (d)'s; this is every other path. Where the frame is too short for its paddings the browser's own reveal
  // left head controls under the strip resting at the foot (Phone's contract reveal at 514×342 and at 780×438 at 175 %,
  // CW's at 514×342 and its native focus there in a contest, measured), so the frame re-centres a head control after any
  // focus as it does after Tab (CockpitTxStrip onFocus, centreInFrame). Every page must be clean: there is no known list.
  // The controls, each with that re-centre switched off (the frame's own scroll writes dropped, the probe's kept):
  // Phone at 514×342 must leave head controls under the strip, and the foot padding without the strip
  // (`--cockpit-txdock-keep-h` alone) must leave Phone's covered at 400×457.
  const HEAD_FOCUSABLES = (route) => `(() => { const fr = document.querySelector('main.board-frame[data-frame="${route}"]'); const strip = fr.querySelector(':scope > .cockpit-txstrip'); window.__rfHead = [...fr.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')].filter((e) => e.getClientRects().length > 0 && !e.disabled && (strip.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING) !== 0); return window.__rfHead.length })()`
  const HEAD_COVERED = (route) => `(() => {
    const fr = document.querySelector('main.board-frame[data-frame="${route}"]')
    const el = document.activeElement
    if (!el || !fr.contains(el)) return null
    const parked = [fr.querySelector(':scope > .cockpit-txstrip'), fr.querySelector(':scope > .cockpit-txdock .cockpit-txdock-keep')].filter(Boolean)
    const r0 = el.getBoundingClientRect()
    if (r0.width === 0 || r0.height === 0) return null
    const r = { left: r0.left, top: r0.top, right: r0.right, bottom: r0.bottom }
    for (let a = el.parentElement; a && a !== fr; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.display === 'contents' || (cs.overflowY === 'visible' && cs.overflowX === 'visible')) continue
      const q = a.getBoundingClientRect()
      r.left = Math.max(r.left, q.left); r.top = Math.max(r.top, q.top); r.right = Math.min(r.right, q.right); r.bottom = Math.min(r.bottom, q.bottom)
    }
    if (r.right - r.left < 1 || r.bottom - r.top < 1) return null
    const t = document.elementFromPoint(Math.min(Math.max((r.left + r.right) / 2, 0), innerWidth - 1), Math.min(Math.max((r.top + r.bottom) / 2, 0), innerHeight - 1))
    return t && parked.some((p) => p.contains(t)) ? (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.className || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 30) : ''
  })()`
  // The controls' switch: the frame's own scroll writes (the re-centre's) dropped; the probe's own, under a flag, kept.
  const NO_RECENTRE = (route) => `(() => {
    const fr = document.querySelector('main.board-frame[data-frame="${route}"]')
    const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    Object.defineProperty(fr, 'scrollTop', { configurable: true, get() { return d.get.call(this) }, set(v) { if (window.__rfProbeScroll) d.set.call(this, v) } })
    return 1
  })()`
  const headReveals = async (p, route) => {
    const n = await p.evaluate(HEAD_FOCUSABLES(route))
    const hit = { native: new Set(), contract: new Set() }
    for (let i = 0; i < n; i++) {
      for (const end of [0, 1]) {
        for (const [how, js] of [['native', 'el.focus()'], ['contract', "el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' })"]]) {
          await p.evaluate(`(() => { document.activeElement?.blur?.(); const fr = document.querySelector('main.board-frame[data-frame="${route}"]'); window.__rfProbeScroll = 1; fr.scrollTop = ${end} ? fr.scrollHeight : 0; window.__rfProbeScroll = 0; return 1 })()`)
          await sleep(20)
          await p.evaluate(`(() => { const el = window.__rfHead[${i}]; if (!el?.isConnected) return 0; ${js}; return 1 })()`)
          // The re-centre runs a frame after the focus (after the contract's scrollIntoView): two frames, then read.
          await p.evaluate(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`)
          await sleep(20)
          const h = await p.evaluate(HEAD_COVERED(route))
          if (h) hit[how].add((end ? 'from the end: ' : 'from the top: ') + h)
        }
      }
    }
    return { n, hit }
  }
  const HEAD_SIZES = [[offMatrix(514, 342), '100'], [offMatrix(400, 457), '100'], [offMatrix(731, 411), '100'], [FLOOR_150, '100'], [SAFETY_CORE[0], '100']]
  const HEAD_CONTROL_CSS = `main.board-frame[data-frame] { scroll-padding-bottom: var(--cockpit-txdock-keep-h, 0px) !important }`
  let headControl = false, recentreControl = false
  for (const [name, route, keySel, entry, state, css, control] of !runs('scroll') ? [] : [
    ...VIEWS.flatMap(([name, route, keySel]) => HEAD_SIZES.flatMap((e) => ['plain', 'a contest running'].map((st) => [name, route, keySel, e, st, null, null]))),
    ['Phone', 'phone', '.ph-ptt', HEAD_SIZES[0], 'plain', null, 'recentre'],
    ['Phone', 'phone', '.ph-ptt', HEAD_SIZES[1], 'plain', HEAD_CONTROL_CSS, 'padding'],
  ]) {
    const at = `${name} ${entry[0].name}${state === 'plain' ? '' : ' contest'}`
    const p = await openPage(route, keySel, entry, css, null, { 'probe.settingsPatch': JSON.stringify({ rigModel: 2036, rigConn: 'serial', flexNativeCat: false }) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
    if (state !== 'plain') { await p.evaluate(`(window.__push({}, { fieldDay: ${JSON.stringify(FD_STATUS)} }), 1)`); await sleep(900) }
    if (control) await p.evaluate(NO_RECENTRE(route))
    const { n, hit } = await headReveals(p, route)
    await p.close()
    const label = control === 'padding' ? ' (CONTROL: the foot padding without the strip, no re-centre)' : control ? ' (CONTROL: no re-centre)' : ''
    console.log(`radioframe: (l) ${at}${label}: ${n} head controls; centre under the strip or keep row: native ${hit.native.size}, contract ${hit.contract.size}${[...hit.native, ...hit.contract].length ? ' · e.g. ' + [...hit.native, ...hit.contract].slice(0, 3).join(' · ') : ''}`)
    for (const how of ['native', 'contract']) for (const h of [...hit[how]].sort()) console.log(`radioframe: (l)   ${how} ${at}${label}: ${h}`)
    if (!n) { reds.push(`${at}: no head control found: check (l) proves nothing here`); continue }
    if (control === 'padding') { headControl = hit.native.size > 0; continue }
    if (control) { recentreControl = hit.native.size + hit.contract.size > 0; continue }
    for (const how of ['native', 'contract']) if (hit[how].size) reds.push(`${at}: ${hit[how].size} head controls revealed by ${how === 'native' ? 'a native focus()' : "the contract's reveal"} stand with their centre under the strip or the keep row: ${[...hit[how]].slice(0, 4).join(' · ')}`)
  }
  if (runs('scroll')) {
    console.log(`radioframe: CONTROL — no re-centre after a head control's focus: ${recentreControl ? "Phone's head controls left under the strip at 514×342 (caught)" : 'NOT caught'}`)
    if (!recentreControl) reds.push("with no re-centre every head control stood clear: check (l) cannot fail")
    console.log(`radioframe: CONTROL — the foot padding without the strip: ${headControl ? "Phone's head controls left under the strip at the foot (caught)" : 'NOT caught'}`)
    if (!headControl) reds.push("the foot padding without the strip left every head control clear: check (l) cannot fail")
  }
  // (h) A CONTEST NEVER TAKES PTT OR LOCK (the contest running, the keyer's DAX note up, then the contest paused), at
  // the floor screen, Full HD and the small windows: no exchange in the frame's keys cell; PTT and Lock whole in their
  // cell and the window and the topmost thing at their centre at the frame's top and end; a real press on PTT keys and
  // its release unkeys; a real click on Lock ticks it. Where the dock is one row, PTT, Lock and Stop TX measure as they
  // did before the contest; stacked or folded, PTT keeps its height and at least its floor width, and Lock its size.
  const KEYS = `(() => {
    const fr = document.querySelector('main.board-frame[data-frame="phone"]')
    const dock = fr?.querySelector(':scope > .cockpit-txdock')
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
    const reach = (e) => {
      if (!e) return { ok: false, why: 'absent' }
      const r = e.getBoundingClientRect()
      if (!(r.width > 0 && r.height > 0)) return { ok: false, why: 'no box' }
      for (let a = e.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a)
        if (cs.display === 'contents' || !/(hidden|auto|scroll|clip)/.test(cs.overflowX + cs.overflowY)) continue
        const q = a.getBoundingClientRect()
        if (r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5 || r.left < q.left - 0.5 || r.right > q.right + 0.5) return { ok: false, why: 'cut by ' + (a.className || a.tagName).toString().split(' ')[0] }
      }
      if (r.top < -0.5 || r.left < -0.5 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) return { ok: false, why: 'outside the window' }
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return t && (t === e || e.contains(t)) ? { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 } : { ok: false, why: 'covered by ' + (t ? (t.className || t.tagName).toString().split(' ')[0] : 'nothing') }
    }
    const ptt = fr?.querySelector('.ph-ptt'), lock = fr?.querySelector('.ph-lock'), give = fr?.querySelector('.ph-fd-give')
    return { row: !!dock && dock.getAttribute('data-fold') !== 'on' && !dock.classList.contains('radio-dock-stack'),
      ptt: { ...box(ptt), ...reach(ptt) }, pttFloor: ptt ? parseFloat(getComputedStyle(ptt).minWidth) || 0 : 0, lock: { ...box(lock), ...reach(lock), checked: !!lock?.querySelector('input')?.checked },
      stopTx: box(fr?.querySelector(':scope > .cockpit-txstrip .op-btn.stop')), give: give ? { ...box(give), text: give.textContent } : null }
  })()`
  const KEY_STATES = [
    ['the contest running', `window.__push({}, { fieldDay: ${JSON.stringify(FD_STATUS)} })`],
    ["the keyer's DAX note up too", null],
    ['the contest paused', `window.__push({}, { fieldDay: ${JSON.stringify({ ...FD_STATUS, running: false, state: 'paused' })} })`],
  ]
  const keysCheck = async (p, at) => {
    const out = []
    const lines = []
    // Before the contest, once the screen has settled (two readings 300 ms apart agree).
    let base = await p.evaluate(KEYS)
    for (let i = 0; i < 20; i++) {
      await sleep(300)
      const again = await p.evaluate(KEYS)
      const same = ['ptt', 'lock', 'stopTx'].every((n) => base[n] && again[n] && Math.abs(base[n].x - again[n].x) < 0.1 && Math.abs(base[n].y - again[n].y) < 0.1)
      base = again
      if (same) break
    }
    for (const [state, push] of KEY_STATES) {
      if (push) await p.evaluate(`(${push}, 1)`)
      else {
        await p.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 })
        await p.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 })
      }
      await sleep(900)
      const where = `${at}, ${state}`
      const range = await p.evaluate('window.__rf.range()')
      for (const y of [0, range]) {
        await p.evaluate(`window.__rf.to(${y})`)
        await sleep(150)
        const k = await p.evaluate(KEYS)
        if (k.give) out.push(`${where}: the exchange stands in the frame's keys cell, which is PTT's and Lock's`)
        for (const n of ['ptt', 'lock']) if (!k[n].ok) out.push(`${where}, scroll ${y}: ${n === 'ptt' ? 'PTT' : 'Lock'} not whole and topmost (${k[n].why})`)
        if (y === 0) {
          for (const n of k.row ? ['ptt', 'lock', 'stopTx'] : ['ptt', 'lock']) {
            const a = base[n], b = k[n]
            // Stacked or folded, the keys' row is the frame's width and shares it (PTT grows into what is left): there
            // PTT keeps its height and at least its own floor (its min-width), and Lock its size.
            const same = k.row ? Math.abs(a?.x - b?.x) <= 0.5 && Math.abs(a?.y - b?.y) <= 0.5 && Math.abs(a?.w - b?.w) <= 0.5 && Math.abs(a?.h - b?.h) <= 0.5
              : n === 'ptt' ? Math.abs(a?.h - b?.h) <= 0.5 && b?.w >= k.pttFloor - 0.5 : Math.abs(a?.w - b?.w) <= 0.5 && Math.abs(a?.h - b?.h) <= 0.5
            if (!a || !b || !same) out.push(`${where}: ${n} not where it was before the contest (${JSON.stringify(a && { x: a.x, y: a.y, w: a.w, h: a.h })} → ${JSON.stringify(b && { x: b.x, y: b.y, w: b.w, h: b.h })})`)
          }
          if (k.ptt.ok) {
            await p.evaluate('(globalThis.__ptt = [], 1)')
            await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: k.ptt.x, y: k.ptt.y })
            await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: k.ptt.x, y: k.ptt.y, button: 'left', clickCount: 1 })
            await sleep(150)
            const down = await p.evaluate('[...(globalThis.__ptt ?? [])]')
            await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: k.ptt.x, y: k.ptt.y, button: 'left', clickCount: 1 })
            await sleep(150)
            const all = await p.evaluate('[...(globalThis.__ptt ?? [])]')
            if (down[0] !== true || all[all.length - 1] !== false) out.push(`${where}: a real press and release on PTT sent ${JSON.stringify(all)}, not a key then an unkey`)
          }
          if (k.lock.ok) {
            await click(p, k.lock.x, k.lock.y)
            await sleep(150)
            const ticked = (await p.evaluate(KEYS)).lock.checked
            await click(p, k.lock.x, k.lock.y)
            await sleep(150)
            if (ticked === k.lock.checked) out.push(`${where}: a real click on Lock did not tick it`)
          }
          lines.push(`${state}: PTT ${k.ptt.ok ? `${k.ptt.x.toFixed(1)},${k.ptt.y.toFixed(1)} ${k.ptt.w.toFixed(1)}×${k.ptt.h.toFixed(1)}` : k.ptt.why} · Lock ${k.lock.ok ? `${k.lock.x.toFixed(1)} ${k.lock.w.toFixed(1)}×${k.lock.h.toFixed(1)}` : k.lock.why} · exchange ${k.give ? `${k.give.w.toFixed(1)} px` : 'none'}`)
        }
      }
      await p.evaluate('window.__rf.to(0)')
    }
    console.log(`radioframe: ${at}: ${base.row ? 'one row' : 'stacked or folded'}; before the contest PTT ${base.ptt.ok ? `${base.ptt.x.toFixed(1)} ${base.ptt.w.toFixed(1)}×${base.ptt.h.toFixed(1)}` : base.ptt.why}, Lock ${base.lock.ok ? `${base.lock.x.toFixed(1)}` : base.lock.why}; ${lines.join('; ')}`)
    return out
  }
  let keysControl = !KEYER_CHECKS
  // The control: an exchange-sized box first in the keys cell, as the exchange stood there.
  const KEYS_CONTROL_CSS = ".radio-dock-keys::before { content: 'GIVE 1D WI'; flex: 0 0 120px; white-space: nowrap }"
  for (const [sz, css] of !KEYER_CHECKS ? [] : [...[FLOOR, FHD, ...SIZES.slice(0, 4).map(([s]) => s)].map((s) => [s, null]), [FLOOR, KEYS_CONTROL_CSS]]) {
    const at = `Phone ${sz.name} 100 with a contest's exchange${css ? ' (CONTROL: an exchange first in the keys cell)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, SLOT_MESSAGES, { 'probe.settingsPatch': JSON.stringify({ rigModel: 2036, rigConn: 'serial', flexNativeCat: false }) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
    await p.evaluate(`(window.__push({ txEnabled: true, txAllowed: true }), 1)`)
    await sleep(600)
    const out = await keysCheck(p, at)
    if (css) keysControl = out.some((r) => /Lock not whole|PTT not whole|not where it was/.test(r))
    else reds.push(...out)
    await p.close()
  }
  console.log(`radioframe: CONTROL — an exchange first in the keys' cell: ${!KEYER_CHECKS ? 'skipped in this part' : keysControl ? 'PTT or Lock lost (caught)' : 'NOT caught'}`)
  if (!keysControl) reds.push("an exchange first in the keys' cell left PTT and Lock whole and in place: check (h) cannot fail")
  // (i) ENTER SENDS MESSAGE'S PLATE IS THERE TO SEE AND TO SWITCH OFF: with ESM on and a contest running, at the floor
  // screen, Full HD and the small windows (the dock's row, stacked and folded), the plate's switch reads on, and at
  // some scroll position of the frame it is whole and the topmost thing at its centre; a real click there saves ESM
  // off for Phone and the switch reads off. In the keys cell it had no room at all. The control: the plate given no
  // room (`display: none`), which must red.
  const ESM_AT = `(() => {
    const fr = document.querySelector('main.board-frame[data-frame="phone"]')
    // Phone draws the plate in two places and shows one by the dock's form: the shown one, else the first.
    const all = fr ? [...fr.querySelectorAll(':scope > .cockpit-txdock .esm-plate .esm-switch')] : []
    const sw = all.find((e) => e.getClientRects().length > 0) ?? all[0]
    if (!sw) return null
    const r = sw.getBoundingClientRect()
    let cut = null
    for (let a = sw.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.display === 'contents' || !/(hidden|auto|scroll|clip)/.test(cs.overflowX + cs.overflowY)) continue
      const q = a.getBoundingClientRect()
      if (r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5 || r.left < q.left - 0.5 || r.right > q.right + 0.5) { cut = (a.className || a.tagName).toString().split(' ')[0]; break }
    }
    const inWin = r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5
    const t = inWin && !cut ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
    return { ok: !!t && (t === sw || sw.contains(t)), why: cut ? 'cut by ' + cut : !inWin ? 'outside the window' : 'covered', x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, on: sw.getAttribute('aria-checked') === 'true' }
  })()`
  let esmControl = !KEYER_CHECKS
  for (const [sz, css] of !KEYER_CHECKS ? [] : [...[FLOOR, FHD, ...SIZES.slice(0, 4).map(([s]) => s)].map((s) => [s, null]), [FLOOR, '.cockpit-txdock .esm-plate { display: none !important }']]) {
    const at = `Phone ${sz.name} 100 with ESM on${css ? ' (CONTROL: the plate given no room)' : ''}`
    const p = await openPage('phone', '.ph-ptt', [sz, '100'], css, SLOT_MESSAGES, { 'probe.settingsPatch': JSON.stringify({ contestEsmPhone: true }) })
    if (!p.ok) { drew = false; console.log(`radioframe: ${at}: the screen never drew its frame`); await p.close(); continue }
    const local = []
    await p.evaluate(`(window.__push({ txEnabled: true, txAllowed: true }, { fieldDay: ${JSON.stringify(FD_STATUS)} }), 1)`)
    await sleep(1000)
    const range = await p.evaluate('window.__rf.range()')
    let found = null
    let first = null
    for (let k = 0; k <= 6 && !found; k++) {
      await p.evaluate(`window.__rf.to(${Math.round((range * k) / 6)})`)
      await sleep(120)
      const e = await p.evaluate(ESM_AT)
      first ??= e
      if (e?.ok) found = e
    }
    if (!first) local.push(`${at}: no ESM plate in the dock`)
    else if (!found) local.push(`${at}: the ESM switch is never whole and topmost at any scroll position (${first.why}, ${first.w.toFixed(1)} px wide)`)
    else {
      if (!found.on) local.push(`${at}: the ESM switch does not read on`)
      await p.evaluate('(globalThis.__esm = [], 1)')
      await click(p, found.x, found.y)
      await sleep(400)
      const saved = await p.evaluate('[...(globalThis.__esm ?? [])]')
      const after = await p.evaluate(ESM_AT)
      if (JSON.stringify(saved) !== JSON.stringify([['phone', false]])) local.push(`${at}: a real click on the ESM switch saved ${JSON.stringify(saved)}, not Phone's ESM off`)
      if (!after || after.on) local.push(`${at}: the ESM switch still reads on after the click`)
    }
    console.log(`radioframe: ${at}: ESM switch ${found ? `whole and topmost (${found.w.toFixed(1)} px), on ${found.on}` : first ? `never reached (${first.why})` : 'absent'}; ${local.length ? local.length + ' problems' : 'switched off by a real click'}`)
    if (css) esmControl = local.length > 0
    else reds.push(...local)
    await p.evaluate('window.__rf.to(0)').catch(() => 0)
    await p.close()
  }
  console.log(`radioframe: CONTROL — the ESM plate given no room: ${!KEYER_CHECKS ? 'skipped in this part' : esmControl ? 'caught' : 'NOT caught'}`)
  if (!esmControl) reds.push('the ESM plate given no room was found fine: check (i) cannot fail')
  // THE SCROLL CONTROLS, CW at 514×342: the strip not parked, and a box over the whole dock.
  const caught = []
  for (const [what, css, wants] of !runs('scroll') ? [] : [
    ['the strip not parked', '.cockpit-txstrip { position: static !important }', /Stop TX/],
    ['a box over the whole dock', ".cockpit-txdock { position: relative } .cockpit-txdock::after { content: ''; position: absolute; inset: 0; z-index: 99 }", /never whole and topmost/],
  ]) {
    const p = await openPage('cw', '.cw-send-btn', SIZES[0], css)
    const s = p.ok ? await scrollChecks(p, 'CONTROL', 'Send') : { reds: [] }
    const hit = s.reds.some((r) => wants.test(r))
    caught.push(hit)
    console.log(`radioframe: CONTROL — CW at 514×342 with ${what}: ${hit ? 'caught' : 'NOT caught'} (${s.reds.length} problems)`)
    await p.close()
  }
  // …and the frame's two guards of a Tab stop taken away, the scroll padding and the strip's reveal: a Tab stop must end
  // under a parked surface. The reveal listens for focusin on the frame, so a focusin stopped at the window never
  // reaches it. The padding alone is the documented case (see the header): printed, not counted.
  for (const [what, cutReveal] of !runs('scroll') ? [] : [["the frame's scroll padding and the strip's Tab reveal taken away", true], ["the frame's scroll padding alone taken away (the reveal stands in; not counted)", false]]) {
    const p = await openPage('cw', '.cw-send-btn', SIZES[0], '.board-frame { scroll-padding: 0 !important }')
    if (p.ok && cutReveal) await p.evaluate(`(() => { window.addEventListener('focusin', (e) => e.stopPropagation(), true); return 1 })()`)
    const hidden = p.ok ? await tabWalk(p) : []
    if (cutReveal) caught.push(hidden.length > 0)
    console.log(`radioframe: CONTROL — CW at 514×342 with ${what}: ${hidden.length ? `${hidden.length} Tab stops under a parked surface${cutReveal ? ' (caught)' : ''}` : cutReveal ? 'NOT caught' : 'none (the reveal holds them)'}`)
    await p.close()
  }
  reachControl = caught.every(Boolean)
  // A part that runs no Phone fold has no fold control to run (the scroll part and the matrix part each run it).
  if (!runs('scroll') && !runs('matrix')) foldControl = true
} finally {
  await browser.close?.()
  await server.close()
  await rm(STUB_API, { force: true })
  await rm(cacheDir, { recursive: true, force: true })
}
for (const r of reds) console.log(`radioframe: RED ${r}`)
if (!foldControl) console.log('radioframe: CONTROL NOT CAUGHT: the keyer below PTT moved nothing on a fold, so check (c) cannot fail')
if (!reachControl) console.log('radioframe: CONTROL NOT CAUGHT: a planted fault in the strip or the dock was found fine, so checks (a) and (b) cannot fail')
if (!stageControl) console.log('radioframe: CONTROL NOT CAUGHT: the width class a step down moved nothing, so check (e) cannot fail')
if (!airControl) console.log('radioframe: CONTROL NOT CAUGHT: the on-air refusal taken away, the Band Activity tick moved nothing, so check (l) cannot fail')
if (!meterControl) console.log('radioframe: CONTROL NOT CAUGHT: the faces a fixed window-sized track, or the cell an equal share, was found fine, so check (m) cannot fail')
// Check (n) runs where the scroll part opens Phone at the floor screen and Full HD; elsewhere it has nothing to hold.
const fitRuns = fitRead > 0
if (fitRuns && !fitControl) console.log("radioframe: CONTROL NOT CAUGHT: Phone's head at the shared 19.2em at Full HD was found to fit, so check (n) cannot fail")
const exit = !drew ? 2 : reds.length > 0 || !foldControl || !reachControl || !stageControl || !airControl || !meterControl || (fitRuns && !fitControl) ? 1 : 0
console.log(`radioframe: ${exit === 0 ? "PASS" : "FAIL"}${PART ? ` (part ${PART})` : ""} (${VIEWS.length} screens × ${SIZES.length} windows, ${reds.length} red)`)
process.exit(exit)
