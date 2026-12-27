// Is every Settings card in one piece, and does what is pressed stay where it is? The questions, as code to run in the
// page, asked by both engines: Chrome (probe/settings-probe.mjs) and WebKitGTK (linux-budget/cards.mjs), which tears
// where Chrome does not.
import { readFileSync } from 'node:fs'

/** The pages of Settings in the order of the rail, by id, read from the app's own list, so that a page added there is looked
 *  at here. `atRest` holds the rail drawn against it. */
export const PAGES = [...(/^export const SETTINGS_TABS\b[^=]*= \[\n([\s\S]*?)^\]/m.exec(readFileSync(new URL('../src/settings/registry.ts', import.meta.url), 'utf8'))?.[1] ?? '')
  .matchAll(/^ *\{ id: '(\w+)'/gm)].map((m) => m[1])
/** Where the page of this id stands in the rail. */
export const page = (id) => {
  if (!PAGES.includes(id)) throw new Error(`Settings has no page ${id}; its pages: ${PAGES.join(', ') || 'none read'}`)
  return PAGES.indexOf(id)
}

/** Shared by the two below. WebKitGTK also answers empty pieces, in the rows of columns above: only drawn ones count. */
const DRAWN = `const drawn = (el) => [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
  const frames = () => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 60))
  const cards = () => [...document.querySelectorAll('.settings-slot > .settings-section:not([data-cards]), .settings-slot > .settings-section[data-cards] > *:not(legend):not(.settings-subsections), .settings-slot > .settings-section[data-cards] > .settings-subsections > .settings-section')].filter((el) => drawn(el).length)
  const split = () => cards().filter((el) => new Set(drawn(el).map((r) => Math.round(r.x))).size > 1).map((el) => el.id || el.closest('[id]').id)
  const outside = () => { const b = document.querySelector('.settings-cards').getBoundingClientRect()
    return cards().filter((el) => drawn(el).some((r) => r.left < b.left - 2 || r.right > b.right + 2)).map((el) => el.id || el.closest('[id]').id) }`

/** The open page's cards made `x` px wide with the page's own padding, whatever the window. */
const TO = `const to = async (x) => { for (let i = 0; i < 4 && Math.abs(width() - x) > 0.05; i++) { sc.style.paddingRight = parseFloat(getComputedStyle(sc).paddingRight) + width() - x + 'px'; await frames() }
    if (Math.abs(width() - x) > 0.05) throw new Error('wanted the cards ' + x + ' px wide, got ' + width()) }`

/** Page `i` opened: its cards, those split over two columns, those that stand off the page, and those whose "?" is drawn
 *  away from them. */
export const SPLIT = (i) => `(async () => { ${DRAWN}
  document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click()
  await new Promise((r) => setTimeout(r, 200)); await frames()
  return JSON.stringify({ page: document.querySelector('.settings-tabs [aria-selected=true]').textContent.trim(), cards: cards().length, split: split(), outside: outside(),
    stray: cards().filter((c) => [...c.querySelectorAll('.settings-help-btn')].some((b) => b.checkVisibility() && drawn(b).some((q) => !drawn(c).some((r) => q.left >= r.left && q.right <= r.right && q.top >= r.top && q.bottom <= r.bottom)))).map((c) => c.id || c.className) }) })()`

/** Windows whose page is a third of a pixel too narrow for one more column, which a rounded width does not show: the width
 *  and Nexus's own scale. */
export const HAIR = [[1887, '110'], [1373, '80']]

/** On the open page, at each width where a column comes or goes (made with the page's own padding, so that it is met to a
 *  quarter of a pixel whatever the window): the cards split or off the page a quarter of a pixel under it, and those a page
 *  that was pressed leaves split or off it when it is narrowed past it. `tried`: how many such widths there were. */
export const NARROW = `(async () => { ${DRAWN}
  const sc = document.querySelector('.settings-scroll'), box = document.querySelector('.settings-cards'), out = { tried: 0, wrong: [] }
  const width = () => parseFloat(getComputedStyle(box).width), s = getComputedStyle(box)
  const w = parseFloat(s.columnWidth), gap = parseFloat(s.columnGap), most = parseInt(s.columnCount)
  ${TO}
  const look = (what) => { const bad = [...new Set([...split(), ...outside()])]; if (bad.length) out.wrong.push(what + ': ' + bad.join(', ')) }
  for (let n = most; w && n > 1; n--) { const edge = n * w + (n - 1) * gap
    if (width() < edge + 2) continue
    out.tried++
    await to(edge - 0.25); look('just too narrow for ' + n + ' columns')
    await to(edge + 2); box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await to(edge - 2); look('pressed, then narrowed to ' + (n - 1) + ' columns') }
  sc.style.paddingRight = ''; await frames()
  return JSON.stringify(out) })()`

/** Windows just wide enough for one more column where the page has no scrollbar and too narrow for it where it has one, at
 *  Nexus's own scale: three columns or two at 80 % on a 1366 laptop and at 100 %, two or one at 100 %. */
const EDGES = [[1366, '80'], [1711, '100'], [1227, '100']]

/** In such a window, on page `i`: the window heights at which the page is too long with the greater number of columns and
 *  fits with the smaller, from its own two lengths. Null: it is not longer with more columns. The scroller is made 10 px
 *  high for it, so that both are measured in full. */
const BETWEEN = (i) => `(async () => { ${DRAWN}
  document.querySelectorAll('.settings-tabs [role=tab]')[${i}].click(); await new Promise((r) => setTimeout(r, 200)); await frames()
  const sc = document.querySelector('.settings-scroll'), box = document.querySelector('.settings-cards'), s = getComputedStyle(box)
  const width = () => parseFloat(getComputedStyle(box).width), zoom = parseFloat(document.documentElement.style.getPropertyValue('--ui-zoom')) || 1
  ${TO}
  const bar = (() => { const d = document.createElement('div'); d.style.cssText = 'overflow-y:scroll;height:20px'; sc.append(d); const w = d.offsetWidth - d.clientWidth; d.remove(); return w })()
  const less = width() - (sc.offsetWidth - sc.clientWidth ? 0 : bar), w = parseFloat(s.columnWidth), gap = parseFloat(s.columnGap)
  const count = (x) => Math.min(parseInt(s.columnCount), Math.floor((x + gap) / (w + gap)))
  const page = document.querySelector('.settings-tabs [aria-selected=true]').textContent.trim(), tall = innerHeight / zoom - sc.clientHeight
  if (count(less) === count(less + bar)) return JSON.stringify({ page, edge: false })
  sc.style.flex = 'none'; sc.style.height = '10px'; await frames()
  const n = count(less + bar); await to(n * w + (n - 1) * gap + 0.5); const more = sc.scrollHeight
  await to(less); const fewer = sc.scrollHeight
  sc.style.flex = sc.style.height = sc.style.paddingRight = ''; await frames()
  return JSON.stringify({ page, edge: true, heights: fewer < more ? [Math.ceil((fewer + tall) * zoom), Math.floor((more + tall) * zoom)] : null }) })()`

/** Page `i` opened anew and left alone: how often in a second a card began to open a column, and the widths the page had. */
const RESTS = (i) => `(async () => { ${DRAWN}
  const tabs = document.querySelectorAll('.settings-tabs [role=tab]')
  tabs[${i} ? 0 : 1].click(); await frames(); tabs[${i}].click(); await new Promise((r) => setTimeout(r, 300)); await frames()
  const sc = document.querySelector('.settings-scroll'), widths = [sc.clientWidth]; let began = 0
  const seen = new MutationObserver((l) => { began += l.filter((m) => m.oldValue === null).length })
  seen.observe(sc, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-column-start'] })
  for (const end = performance.now() + 1000; performance.now() < end;) { await new Promise((r) => requestAnimationFrame(r)); if (widths.at(-1) !== sc.clientWidth) widths.push(sc.clientWidth) }
  seen.disconnect()
  return JSON.stringify({ began, turns: widths.length - 1, widths: [...new Set(widths)] }) })()`

/** Whether a page comes to rest: the scrollbar must not take the width of a column that then takes the scrollbar away. Every
 *  page that is longer with one column more is opened, untouched, in windows of the heights between its two lengths, 4 px
 *  apart. `open(size, scale)` opens Settings and answers how to ask and resize it. The control: with the scrollbar let come
 *  and go again some window must read as restless. */
export async function atRest(open, red) {
  // Every page but Radio and Uploads: the status column beside those two puts their edges elsewhere.
  const pages = [...PAGES.keys()].filter((i) => i !== page('radio') && i !== page('uploads'))
  let looked = 0
  for (const [w, scale] of EDGES) {
    const { ask, resize, close } = await open([w, 1000], scale)
    const drawn = +(await ask(`(async () => JSON.stringify(document.querySelectorAll('.settings-tabs [role=tab]').length))()`))
    if (drawn !== PAGES.length) throw new Error(`the rail draws ${drawn} pages, src/settings/registry.ts names ${PAGES.length}: ${PAGES.join(', ')}`)
    const walk = async (i, found) => {
      await resize([w, 1000])
      const b = await ask(BETWEEN(i))
      if (!b.edge) throw new Error(`${w} px wide at scale ${scale}, ${b.page}: a scrollbar more or less no longer changes the number of columns; set EDGES anew`)
      for (let h = Math.max(600, b.heights?.[0] ?? Infinity); h <= Math.min(1440, b.heights?.[1] ?? 0); h += 4) {
        await resize([w, h])
        const r = await ask(RESTS(i))
        if ((r.began || r.turns) && found(`${w}×${h} at scale ${scale}, ${b.page}: never comes to rest: in a second its width changed ${r.turns} times (${r.widths.join(', ')}) and a card began a column ${r.began} times`)) return
        looked++
      }
    }
    for (const i of pages) await walk(i, red)
    if (w === 1711) {
      await ask(LET_GO)
      let seen = false
      await walk(CW, () => (seen = true))
      if (!seen) red('control: with the scrollbar let come and go again CW read as at rest at every height, so nothing could be seen to flicker')
      await ask(TIGHTEN)
    }
    await close?.()
  }
  if (!looked) throw new Error('no page was looked at between its two lengths')
  return looked
}

/** On the open page, every "?" and every choice of buttons pressed: how many, those that left their place, and the cards
 *  split by a press. A few pixels are the card's own (a "?" beside its text); a page that
 *  gets too short to stay scrolled as far is no fault. Fifteen presses from the `from`th, and whether there are `more`: one
 *  answer of the browser may take ten seconds. `shove`: the control, every press also pushes the page down. */
const PRESSED = (from, shove) => `(async () => { ${DRAWN}
  const sc = document.querySelector('.settings-scroll'), out = { pressed: 0, moved: [], split: [], more: false }
  const all = [...document.querySelectorAll('.settings-cards .settings-help-btn, .settings-cards #settings-rig-more .theme-chip')]
  out.more = all.length > ${from + 15}
  for (const el of all.slice(${from}, ${from + 15})) {
    if (!drawn(el).length || el.disabled) continue
    el.scrollIntoView({ block: 'center' }); await frames()
    const was = drawn(el).pop(), foot = sc.scrollTop + sc.clientHeight
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); el.click()
    if (${shove}) document.querySelector('.settings-cards').style.marginTop = 60 * ++out.pressed + 'px'
    else out.pressed++
    await frames()
    const is = el.isConnected && drawn(el).pop()
    if (is && sc.scrollHeight >= foot && (Math.abs(is.x - was.x) > 20 || Math.abs(is.y - was.y) > 12)) out.moved.push((el.closest('.settings-field')?.querySelector('.settings-label')?.textContent ?? el.textContent) + ' by ' + Math.round(is.x - was.x) + ', ' + Math.round(is.y - was.y))
    out.split.push(...split())
  }
  return JSON.stringify(out) })()`

/** All of the open page's presses, `ask` running the code in the page and giving back what it answered. */
export async function pressAll(ask, shove = false) {
  const sum = { pressed: 0, moved: [], split: new Set() }
  for (let from = 0, more = true; more; from += 15) {
    const m = await ask(PRESSED(from, shove))
    sum.pressed += m.pressed
    sum.moved.push(...m.moved)
    m.split.forEach((c) => sum.split.add(c))
    more = m.more
  }
  return { ...sum, split: [...sum.split] }
}

/** The control of SPLIT: the rules that hold a card whole taken away. */
export const LOOSEN = `(() => { const s = document.createElement('style'); s.id = '__loose'
  s.textContent = '.settings-cards * { break-inside: auto !important; break-before: auto !important } .settings-slot::before { display: none !important }'
  document.head.appendChild(s); return '1' })()`
/** The control of `outside`: every card opens a column, more of them than the page has. */
export const CROWD = `(() => { const s = document.createElement('style'); s.id = '__loose'
  s.textContent = '.settings-cards .settings-slot > *, .settings-cards .settings-slot > [data-cards] > * { break-before: column !important }'
  document.head.appendChild(s); return '1' })()`
/** The control of `atRest`, and the page it is made on. */
const LET_GO = `(() => { const s = document.createElement('style'); s.id = '__loose'
  s.textContent = '.settings-scroll { overflow-y: auto !important }'
  document.head.appendChild(s); return '1' })()`
const CW = page('cw')
export const TIGHTEN = `(() => { document.getElementById('__loose').remove(); return '1' })()`
