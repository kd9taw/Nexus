// The areas' quick lists in real Chrome, for what jsdom cannot see: `scripts/browser-probe --desktop areamenu`.
//
// THE PROMISE (shell/AreaMenu): AN AREA'S QUICK LIST COVERS NO TRANSMIT CONTROL AND MOVES NOTHING. On the Logbook (the
// second row's four transmit buttons) and on CW (a cockpit's own stops) at every matrix and spec screen at the app's
// fit; on the Contest screen, FT, SSTV and RTTY (its Esc stop and sequencer abort in the dock) at the safety screens
// (SAFETY_CORE: a transmit-safety promise, so it keeps the windows under the comfort floor); and on all six pinned at 100 % at
// 1366×768 at 175 %, the laptop and a 700 px window (xs): a real pointer resting on each area with more than one section opens
// its list, wholly inside the window, with the keyboard's focus where it was; the list lies over none of TX On/Off,
// Tune, Stop TX and Hold Tx and not over the global bar; every stop control on screen is where it was and is the
// topmost thing over its whole face (itself, or its mirror in the stop layer exactly over it); neither bar changed
// size; and the pointer leaving closes it. From the keyboard: ↓ on a focused area opens its list with focus on a
// section, and Esc closes it with focus back on the area.
//
// THE CONTROL, run every time: a list forced over the row's right end with the stop layer taken away. It must read
// as lying over the transmit buttons AND as covering Stop TX; if it does not, the checks cannot fail and the probe
// says so instead of passing.
//
// exit: 0 the promise holds · 1 a red, or a control that could not fail · 2 a screen never drew
import { BELOW_FLOOR, FHD, LAPTOP, MATRIX, SAFETY_CORE, SPEC, offMatrix } from './sizes.mjs'
import { pool, sleep, startApp } from './realapp.mjs'

/** Pinned at the app's 100 %: the layout in the window's own px. */
const PIN = { 'nexus-ui-scale-mode': '100' }
/** Every screen of MATRIX and SPEC, once. */
const EVERY_SIZE = [...new Map([...MATRIX, ...SPEC.map((e) => e.size)].map((s) => [`${s.w}×${s.h}@${s.scale}`, s])).values()]

let code = 0
let reds = 0
const red = (msg) => { console.error(`areamenu-probe: RED ${msg}`); reds++; code = code || 1 }
const never = (msg) => { console.error(`areamenu-probe: ${msg}`); code = 2 }

const app = await startApp('areamenu')
const style = (page, css) => page.evaluate(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); return 1 })()`)

try {
  /** The page as it stands: the open list (if any), the row's transmit buttons, every stop control, the bars. */
  const MENUS = `(() => {
    const d = document.documentElement, bar = document.querySelector('header.shell-bar')
    const z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
    const vwE = parseFloat(d.style.getPropertyValue('--vw-eff'))
    if (!bar || !d.getAttribute('data-viewport') || !Number.isFinite(vwE) || Math.abs(vwE * z - innerWidth) > 1) return null
    const r1 = (v) => Math.round(v * 10) / 10
    const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(r1) }
    const drawn = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[hidden]') }
    const row = document.querySelector('.shell-row'), list = document.querySelector('.shell-area-menu[role="menu"]'), tx = row?.querySelector('.op-controls')
    const over = (a, b) => { const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); return p.left < q.right && p.right > q.left && p.top < q.bottom && p.bottom > q.top }
    // A stop control is on top where the topmost thing at a point is itself or its mirror in the stop layer.
    const stops = [...document.querySelectorAll('[data-stop-control]')].filter((e) => drawn(e) && !e.closest('.stop-layer')).map((e) => {
      const q = e.getBoundingClientRect()
      let covered = 0, mirrored = 0
      for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const x = q.left + q.width * (0.12 + 0.19 * i), y = q.top + q.height * (0.2 + 0.3 * j)
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
        const t = document.elementFromPoint(x, y)
        if (t && (t === e || e.contains(t))) continue
        if (t && t.closest('.stop-layer')) mirrored++
        else covered++ }
      return { what: e.getAttribute('data-stop-control'), box: box(e), covered, mirrored, underList: !!list && over(list, e) } })
    const lr = list?.getBoundingClientRect()
    return { vp: d.getAttribute('data-viewport'), areas: [...bar.querySelectorAll('.shell-areas > .shell-area[aria-haspopup="menu"]')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.area, x: r1(r.left + r.width / 2), y: r1(r.top + r.height / 2) } }),
      list: list ? { area: bar.querySelector('.shell-area[aria-expanded="true"]')?.dataset.area ?? null, items: list.querySelectorAll('[role="menuitem"]').length, box: box(list),
        inside: lr.left >= -0.5 && lr.top >= -0.5 && lr.right <= innerWidth + 0.5 && lr.bottom <= innerHeight + 0.5, overTx: !!tx && over(list, tx), overBar: lr.top < bar.getBoundingClientRect().bottom - 0.5 } : null,
      stops, bar: box(bar), row: row ? box(row) : null, tx: tx ? box(tx) : null,
      focus: document.activeElement ? (document.activeElement.className || document.activeElement.tagName).toString().split(' ')[0] + '|' + (document.activeElement.dataset?.area ?? document.activeElement.dataset?.section ?? '') : '' }
  })()`
  const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 0.6)
  const moveTo = (page, x, y) => page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, pointerType: 'mouse' })
  /** What is wrong with one open list against the page before it opened, as words. */
  const menuFaults = (m, rest, area) => {
    const out = []
    if (!m.list) return [`the ${area} list did not open`]
    if (m.list.area !== area) out.push(`the open list is ${m.list.area}'s`)
    if (m.list.items < 2) out.push(`${m.list.items} item(s) in the list`)
    if (!m.list.inside) out.push(`the list runs outside the window (${m.list.box})`)
    if (m.list.overBar) out.push('the list lies over the global bar')
    if (m.list.overTx) out.push(`the list (${m.list.box}) lies over the row's transmit buttons (${m.tx})`)
    if (m.focus !== rest.focus) out.push(`keyboard focus moved from ${rest.focus || 'nothing'} to ${m.focus}`)
    if (!same(m.bar, rest.bar) || (m.row && !same(m.row, rest.row))) out.push(`the bars changed size (${m.bar} / ${m.row}, were ${rest.bar} / ${rest.row})`)
    if (m.tx && !same(m.tx, rest.tx)) out.push(`the transmit buttons moved from ${rest.tx} to ${m.tx}`)
    if (m.stops.length !== rest.stops.length) out.push(`${m.stops.length} stop control(s) on screen, ${rest.stops.length} before`)
    m.stops.forEach((st, i) => {
      const was = rest.stops[i]
      if (was && !same(st.box, was.box)) out.push(`${st.what} moved from ${was.box} to ${st.box}`)
      if (st.covered) out.push(`${st.what} is covered at ${st.covered} of 15 points`)
    })
    return out
  }
  /** One page on `view`: at each size, the page at rest, then each area's list opened by a resting pointer. */
  const lists = async (view, sizes, storage, css = null) => {
    const page = await app.openPage(view, sizes[0], storage)
    const out = []
    try {
      if (!(await app.settle(page, MENUS))) return sizes.map((s) => [s, null])
      if (css) await style(page, css)
      for (const s of sizes) {
        await page.resize(s)
        await moveTo(page, 2, s.h - 2)
        const rest = await app.settle(page, MENUS)
        if (!rest || (await page.activeView()) !== view) { out.push([s, null]); continue }
        const opened = []
        for (const a of rest.areas) {
          await moveTo(page, a.x, a.y)
          await sleep(260)
          const m = await app.settle(page, MENUS, 12, 60)
          opened.push([a.id, m])
          // The pointer leaves: the list closes after its grace (asked for until it has, for up to 2 s on a loaded box).
          await moveTo(page, 2, s.h - 2)
          for (let i = 0; i < 20; i++) { await sleep(100); if (!(await page.evaluate(`!!document.querySelector('.shell-area-menu')`))) break }
        }
        out.push([s, { rest, opened, after: await page.evaluate(MENUS) }])
      }
    } finally {
      await page.close()
    }
    return out
  }
  // The Logbook (the row's four transmit buttons) and CW (a cockpit's own stops) at every screen; the Contest screen,
  // FT, SSTV and RTTY at the representative set. Every one of them also pinned at 100 % at the narrow windows.
  const WHOLE = ['logbook', 'cw'], CORE_ONLY = ['fieldDay', 'operate', 'sstv', 'rtty']
  const VIEWS = [...WHOLE, ...CORE_ONLY]
  const XS = offMatrix(700, 800)
  const jobs = VIEWS.flatMap((v) => [['fit', {}, WHOLE.includes(v) ? EVERY_SIZE : SAFETY_CORE], ['100 %', PIN, [XS, BELOW_FLOOR, LAPTOP]]].map(([name, st, sizes]) => async () => [v, name, await lists(v, sizes, st)]))
  let rows = 0, mirrored = 0
  const tiers = new Set()
  for (const [view, scale, res] of await pool(jobs, 4)) {
    for (const [s, r] of res) {
      const at = `${view} at ${s.name} (${s.w}×${s.h}), ${scale}`
      if (!r) { never(`${at}: never drew`); continue }
      tiers.add(r.rest.vp)
      if (r.rest.areas.length < 4) red(`${at}: only ${r.rest.areas.length} area(s) have a list`)
      if (r.rest.stops.length === 0) red(`${at}: no stop control on screen`)
      for (const [area, m] of r.opened) {
        rows++
        const faults = m ? menuFaults(m, r.rest, area) : ['never read']
        if (faults.length) red(`${at} [${r.rest.vp}], ${area}: ${faults.join('; ')}`)
        if (m) mirrored += m.stops.filter((st) => st.mirrored > 0).length
      }
      if (r.after?.list) red(`${at}: a list is still open after the pointer left`)
    }
  }
  if (!tiers.has('xs') || !tiers.has('sm')) red(`the lists were opened at ${[...tiers].sort().join(' ')} only: the narrow windows, where the row's transmit buttons are nearest, were not reached`)
  console.log(`areamenu-probe: MENUS ${rows} lists opened by a resting pointer over ${VIEWS.length} screens (${[...tiers].sort().join(' ')}); a stop control stood under a list and was mirrored above it ${mirrored} time(s)`)

  // The keyboard: ↓ on a focused area opens its list with focus on a section; Esc closes it, focus back on the area.
  {
    const page = await app.openPage('logbook', FHD, {})
    try {
      if (!(await app.settle(page, MENUS))) never('logbook, the keyboard: never drew')
      else {
        await page.evaluate(`document.querySelector('.shell-area[data-area="log"]').focus(), 1`)
        const key = (k, code) => page.call('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code }).then(() => page.call('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }))
        await key('ArrowDown', 40)
        await sleep(150)
        const open = await page.evaluate(MENUS)
        await key('Escape', 27)
        await sleep(150)
        const shut = await page.evaluate(MENUS)
        if (!open.list || open.list.area !== 'log' || !open.focus.startsWith('shell-area-item|logbook')) red(`logbook, the keyboard: ↓ on the Log area gave ${open.list ? `the ${open.list.area} list` : 'no list'} with focus on ${open.focus}`)
        if (shut.list || shut.focus !== 'shell-area|log') red(`logbook, the keyboard: after Esc the list is ${shut.list ? 'open' : 'closed'} and focus is on ${shut.focus}`)
      }
    } finally {
      await page.close()
    }
  }

  // CONTROL: the list forced over the row's right end, and the stop layer taken away.
  const [[, c]] = await lists('logbook', [FHD], PIN, '.shell-area-menu{left:auto!important;right:0!important;top:36px!important;min-height:120px}.stop-layer{display:none!important}')
  const cf = c ? c.opened.flatMap(([area, m]) => (m ? menuFaults(m, c.rest, area) : [])) : []
  console.log(`areamenu-probe: CONTROL a list forced over the row's right end with no stop layer: ${[...new Set(cf)].join('; ') || 'nothing wrong read'}`)
  if (!cf.some((f) => f.includes("lies over the row's transmit buttons")) || !cf.some((f) => f.includes('is covered at'))) { console.error('areamenu-probe: CONTROL FAILED — a list over the transmit buttons with no stop layer read as clear; the promise cannot fail'); code = code || 1 }

  if (code === 0) console.log('areamenu-probe: PASS — every area\'s quick list opens inside the window under a resting pointer, over no transmit button, with every stop control on top and in place and the bars unmoved, from xs to xxxl; the keyboard opens and closes it; the control is caught')
  else console.error(`areamenu-probe: ${reds} red`)
  await sleep(50)
  process.exitCode = code
} finally {
  await app.stop()
}
