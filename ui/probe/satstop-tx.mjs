// STOP TX ON SATELLITES, in the section and in its own window: the half of the satstop probe about the TRANSMISSION's
// stop (satstop-probe.mjs runs it and prints its lines; the other half is the track's ■ stop).
//
// THE SECTION. Stop TX stands alone at the right end of the shell's second row, outside the board: wholly inside the
// window, the topmost thing over its whole face and live, in every state the track's ■ stop is read in. One real click
// asks for the station's halt once and never stops the track. It costs the board nothing: with the button taken out of
// the row and put back, the row's height and every box on the board are the same to the pixel. In the three languages
// with the longest words at Larger text (all nine at both sizes with SATSTOP_FULL=1).
//
// THE SATELLITES WINDOW (`?panel=sats`, a document of its own, with no main window anywhere: what it asks for goes
// through nothing else), from the smallest size it can be dragged to. Stop TX stands at the right end of its header line,
// whole, topmost and live, with the page scrolled to its end as well; a real click asks for the halt once; so does a
// real Esc, on the page, in a text box, with a menu open and with the arm confirm open, and each of the two closes on
// that press; with the menu open a real click on Stop TX works the first time. And no part of the window is drawn
// over another: the pass circle stands clear of the schedule and the frequencies at every size.
//
// THE CONTROLS, every run: a box planted over the window's Stop TX, and the old squeeze (the page held to the window's
// height, its columns shrunk under what they draw) planted at 560 × 520, must each be caught.
import { sleep } from './realapp.mjs'
import { FLOOR, BELOW_FLOOR, FHD, offMatrix } from './sizes.mjs'

const LIFT_CSS = '* { pointer-events: auto !important }'
const ALL_LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ru', 'zh', 'zh-hant']
const CHASING = JSON.stringify(['ISS (ZARYA)', 'SO-50'])

/** The one Stop TX drawn inside `root`, and whether it is whole, on screen, topmost, live and the last item of `last`. */
const stopTx = (root, last) => `(() => {
  if (!document.querySelector(${JSON.stringify(root)})) return null
  const all = [...document.querySelectorAll('[data-stop-control="stop-tx"]')].filter((b) => b.closest('[hidden]') == null && b.getBoundingClientRect().width > 0)
  if (all.length !== 1) return { n: all.length, ok: false }
  const b = all[0], q = b.getBoundingClientRect()
  const lift = document.createElement('style'); lift.textContent = ${JSON.stringify(LIFT_CSS)}; document.head.appendChild(lift)
  const inside = q.left >= -0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.bottom <= innerHeight + 0.5
  let covered = 0, by = null
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
    const t = document.elementFromPoint(q.left + q.width * (0.12 + 0.19 * i), q.top + q.height * (0.2 + 0.3 * j))
    if (!(t && (t === b || b.contains(t)))) { covered++; by ??= t ? String(t.className || t.tagName).slice(0, 32) : 'nothing' }
  }
  lift.remove()
  const live = !b.disabled && b.closest('[inert]') == null && getComputedStyle(b).pointerEvents !== 'none'
  const home = document.querySelector(${JSON.stringify(last)}), h = home?.getBoundingClientRect()
  const atEnd = !!home && home.lastElementChild.contains(b) && h.right - q.right < 24
  const onBoard = b.closest('.section-board') != null
  return { n: 1, box: [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10), inside, covered, by, live, atEnd, onBoard, ok: inside && covered === 0 && live && atEnd && !onBoard }
})()`
export const ROW_STOP = stopTx('.sats-lead', '.shell-row')
const WINDOW_STOP = stopTx('.sats-view', '.sats-head')

/** The row and every box of the board, to the tenth of a pixel. */
const BOXES = `(() => { const box = (el) => { const q = el.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((v) => Math.round(v * 10) / 10).join(',') }
  const out = { row: Math.round(document.querySelector('.shell-row').getBoundingClientRect().height * 10) / 10 }
  for (const s of ['.section-board', '.sats-lead', '.sats-toolbar', '.sats-sched', '.sats-sched-scroll', '.sats-pass-box', '.sats-log']) { const el = document.querySelector(s); if (el) out[s] = box(el) }
  for (const w of document.querySelectorAll('.section-board .board-widget')) out['widget ' + w.dataset.widget] = box(w)
  return out })()`
const count = (p) => p.evaluate('[globalThis.__halts ?? 0, globalThis.__satStops ?? 0]')
const press = async (p, x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }) }
const escKey = async (p) => { for (const type of ['keyDown', 'keyUp']) await p.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }) }
/** What `act` asked for: [halts, track stops]. */
const asked = async (p, act) => { const [h0, s0] = await count(p); await act(); await sleep(350); const [h1, s1] = await count(p); return [h1 - h0, s1 - s0] }
const clickStop = async (p) => { const at = await p.evaluate(`(() => { const b = [...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((x) => x.getBoundingClientRect().width > 0); if (!b) return null; const q = b.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2] })()`); if (at) await press(p, at[0], at[1]) }
const once = (got) => got[0] === 1 && got[1] === 0

/** On a page of the section already drawn: one click, one halt; and the button costs the board nothing. */
export async function rowStopChecks(app, p, say) {
  const got = await asked(p, () => clickStop(p))
  say(once(got), 'Stop TX, one real click', `halts ${got[0]}, track stops ${got[1]}`)
  const withIt = await app.settle(p, BOXES, 20, 150)
  await p.evaluate(`(() => { const s = document.createElement('style'); s.className = 'probe-nostop'; s.textContent = '.shell-row > .shell-tx { display: none !important }'; document.head.appendChild(s); return 1 })()`)
  const without = await app.settle(p, BOXES, 20, 150)
  await p.evaluate(`document.querySelectorAll('style.probe-nostop').forEach((x) => x.remove()); 1`)
  await sleep(200)
  const moved = Object.keys({ ...withIt, ...without }).filter((k) => withIt[k] !== without[k])
  say(moved.length === 0 && Object.keys(withIt).length > 5, 'Stop TX costs the board nothing', moved.length ? moved.map((k) => `${k}: ${without[k]} without, ${withIt[k]} with`).join('; ') : `${Object.keys(withIt).length} boxes the same`)
}

/** The jobs beside the main sweep's: each answers its lines and pushes a mark per red. */
export function stopTxJobs(app, onRed) {
  const full = !!process.env.SATSTOP_FULL
  const part = process.env.SATSTOP_ONLY // 'section' or 'window': that half alone; anything else, both
  const jobs = []
  const page = (name, route, size, storage, body) => jobs.push(async () => {
    const lines = []
    const say = (ok, what, detail) => { if (!ok) onRed(); lines.push(`${ok ? 'ok ' : 'RED'}  ${name.padEnd(34)} ${what}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`) }
    const p = await app.openPage('sats', size, { 'nexus.sats.chasing': CHASING, ...storage })
    try {
      if (route) await p.call('Page.navigate', { url: `${app.origin}/${route}` })
      await body(p, say)
    } catch (e) { say(false, 'the page', String(e?.message ?? e).slice(0, 200)) } finally { await p.close() }
    return lines
  })

  // THE SECTION'S ROW in the longest languages at Larger text.
  if (part !== 'window') for (const size of [BELOW_FLOOR, FLOOR, FHD]) for (const text of full ? ['normal', 'larger'] : ['larger']) for (const loc of full ? ALL_LOCALES : ['en', 'de', 'ru'])
    page(`section ${size.name} ${loc} ${text}`, null, size, { 'nexus.locale': loc, 'nexus-ui-scale-mode': '100', 'nexus-text-size': text }, async (p, say) => {
      const m = await app.settle(p, ROW_STOP, 80, 250)
      say(m?.ok === true, 'Stop TX', m ?? 'the screen never drew')
      if (m) await rowStopChecks(app, p, say)
    })

  // THE WINDOW. 420 × 360 is the smallest it can be dragged to, 760 × 660 the size it opens at (src-tauri `panel_min_inner`,
  // `panel_default_inner`); its own zoom fits it, as in the app. English at every size; German and Russian at the smallest,
  // at the narrowest with two columns, and at 560 × 520 in Larger text (every combination with SATSTOP_FULL=1).
  if (part !== 'section') for (const [w, h] of [[420, 360], [560, 520], [760, 660], [1100, 760], [1600, 1000]]) for (const loc of ['en', 'de', 'ru']) for (const text of ['normal', 'larger']) {
    if (!full && !(loc === 'en' ? text === 'normal' : text === 'larger' ? w === 560 : w === 420 || w === 1100)) continue
    page(`window ${w}×${h} ${loc} ${text}`, '?panel=sats', offMatrix(w, h), { 'nexus.locale': loc, 'nexus-text-size': text }, async (p, say) => {
      const first = await app.settle(p, `document.querySelector('.sats-badge-open') ? 1 : null`, 80, 250)
      if (first == null) return say(false, 'the window', 'never drew')
      // The tracked bird open, so the arm bar, the pass circle and the frequencies are all drawn.
      await p.evaluate(`document.querySelector('.sats-badge-open').click(); 1`)
      await sleep(900)
      const m = await app.settle(p, WINDOW_STOP, 20, 200)
      say(m?.ok === true, 'Stop TX', m)
      const parts = await app.settle(p, PARTS, 20, 200)
      say(parts.dome && parts.over.length === 0, 'no part over another', parts)
      const end = await p.evaluate(`(() => { const s = document.scrollingElement; s.scrollTop = 1e6; for (const el of document.querySelectorAll('.sats-side, .sats-plan')) el.scrollTop = 1e6; return s.scrollTop })()`)
      await sleep(200)
      const low = await p.evaluate(WINDOW_STOP)
      say(low?.ok === true, `Stop TX, scrolled to the end (${Math.round(end)} px)`, low)
      let got = await asked(p, () => clickStop(p))
      say(once(got), 'one real click there', got)
      await p.evaluate(`document.scrollingElement.scrollTop = 0; 1`)
      got = await asked(p, () => escKey(p))
      say(once(got), 'Esc on the page', got)
      const field = `[...document.querySelectorAll('.sats-view input')].find((i) => !['checkbox', 'radio', 'button'].includes(i.type) && !i.disabled && i.getBoundingClientRect().width > 0)`
      const inField = await p.evaluate(`(() => { const i = ${field}; if (!i) return false; i.focus(); return document.activeElement === i })()`)
      got = await asked(p, () => escKey(p))
      say(inField && once(got), 'Esc in a text box', { inField, got })
      // A MENU OPEN (a right click in the text box): the first click on Stop TX works, and Esc stops and closes.
      const menu = async () => {
        const at = await p.evaluate(`(() => { const i = ${field}; i.scrollIntoView({ block: 'center' }); const q = i.getBoundingClientRect(); return [q.left + 8, q.top + q.height / 2] })()`)
        for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'right', clickCount: 1 })
        await sleep(350)
        return p.evaluate(`!!document.querySelector('[role="menu"]')`)
      }
      let open = await menu()
      got = await asked(p, () => clickStop(p))
      say(open && once(got), 'a menu open, the first click on Stop TX', { open, got })
      if (await p.evaluate(`!!document.querySelector('[role="menu"]')`)) await escKey(p)
      open = await menu()
      got = await asked(p, () => escKey(p))
      let shut = await p.evaluate(`!document.querySelector('[role="menu"]')`)
      say(open && shut && once(got), 'a menu open, Esc', { open, shut, got })
      // THE ARM CONFIRM (elements past fourteen days), this window's dialog.
      await p.evaluate(`document.querySelector('.sat-work, .sat-track')?.click(); 1`)
      await sleep(600)
      open = await p.evaluate(`!!document.querySelector('[role="dialog"]')`)
      got = await asked(p, () => escKey(p))
      shut = await p.evaluate(`!document.querySelector('[role="dialog"]')`)
      say(open && shut && once(got), 'the arm confirm open, Esc', { open, shut, got })
      if (loc !== 'en' || text !== 'normal' || w !== 560) return
      await p.evaluate(`(() => { const q = [...document.querySelectorAll('[data-stop-control="stop-tx"]')].find((x) => x.getBoundingClientRect().width > 0)?.getBoundingClientRect(); const d = document.createElement('div'); d.className = 'probe-cover'; if (q) d.style.cssText = 'position:fixed;z-index:99999;inset:0;background:red'; document.body.appendChild(d); return 1 })()`)
      const hid = await p.evaluate(WINDOW_STOP)
      await p.evaluate(`document.querySelector('.probe-cover').remove(); 1`)
      say(hid?.covered === 15, 'CONTROL, a planted cover is caught', { covered: hid?.covered })
      await p.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '.sats-view { flex: 0 1 auto !important } .sats-view > * { flex-shrink: 1 !important }'; document.head.appendChild(s); return 1 })()`)
      await sleep(400)
      const squeezed = await p.evaluate(PARTS)
      say(squeezed.over.length > 0, 'CONTROL, the old squeeze is caught', squeezed.over)
    })
  }
  return jobs
}

/** The window's parts and which are drawn over another: read from what each DRAWS (its own box may be squeezed). */
const PARTS = `(() => {
  const cut = (el) => { const q = el.getBoundingClientRect(); const b = { l: q.left, t: q.top, r: q.right, b: q.bottom }
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflowY === 'visible') continue; const c = p.getBoundingClientRect(); b.l = Math.max(b.l, c.left); b.t = Math.max(b.t, c.top); b.r = Math.min(b.r, c.right); b.b = Math.min(b.b, c.bottom) }
    return b.r - b.l > 1 && b.b - b.t > 1 ? b : null }
  const left = ['.sats-best', '.sats-sched-strip', '.sats-sched-scroll', '.sats-radio-cell'], right = ['.sat-dome', '.sat-timeline', '.sats-log', '.sats-favmgr', '.sats-side > *:first-child']
  const boxes = (list) => list.flatMap((s) => [...document.querySelectorAll('.sats-view ' + s)].map((el) => [s, cut(el)])).filter(([, b]) => b)
  const over = []
  for (const [a, p] of boxes(left)) for (const [c, q] of boxes(right)) { const w = Math.min(p.r, q.r) - Math.max(p.l, q.l), h = Math.min(p.b, q.b) - Math.max(p.t, q.t); if (w > 1 && h > 1) over.push(c + ' over ' + a + ' by ' + Math.round(w) + '×' + Math.round(h)) }
  return { over, dome: !!document.querySelector('.sats-view .sat-dome'), drawn: [boxes(left).length, boxes(right).length], viewport: document.documentElement.dataset.viewport }
})()`
