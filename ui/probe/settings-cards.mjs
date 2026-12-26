// Is every Settings card in one piece, and does what is pressed stay where it is? The questions, as code to run in the
// page, asked by both engines: Chrome (probe/settings-probe.mjs) and WebKitGTK (linux-budget/cards.mjs), which tears
// where Chrome does not.

/** Shared by the two below. WebKitGTK also answers empty pieces, in the rows of columns above: only drawn ones count. */
const DRAWN = `const drawn = (el) => [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
  const frames = () => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 60))
  const cards = () => [...document.querySelectorAll('.settings-slot > .settings-section:not([data-cards]), .settings-slot > .settings-section[data-cards] > *:not(legend):not(.settings-subsections), .settings-slot > .settings-section[data-cards] > .settings-subsections > .settings-section')].filter((el) => drawn(el).length)
  const split = () => cards().filter((el) => new Set(drawn(el).map((r) => Math.round(r.x))).size > 1).map((el) => el.id || el.closest('[id]').id)
  const outside = () => { const b = document.querySelector('.settings-cards').getBoundingClientRect()
    return cards().filter((el) => drawn(el).some((r) => r.left < b.left - 2 || r.right > b.right + 2)).map((el) => el.id || el.closest('[id]').id) }`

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
  const to = async (x) => { for (let i = 0; i < 4 && Math.abs(width() - x) > 0.05; i++) { sc.style.paddingRight = parseFloat(getComputedStyle(sc).paddingRight) + width() - x + 'px'; await frames() }
    if (Math.abs(width() - x) > 0.05) throw new Error('wanted the cards ' + x + ' px wide, got ' + width()) }
  const look = (what) => { const bad = [...new Set([...split(), ...outside()])]; if (bad.length) out.wrong.push(what + ': ' + bad.join(', ')) }
  sc.style.overflowY = 'scroll' // the scrollbar neither comes nor goes with the number of columns
  for (let n = most; w && n > 1; n--) { const edge = n * w + (n - 1) * gap
    if (width() < edge + 2) continue
    out.tried++
    await to(edge - 0.25); look('just too narrow for ' + n + ' columns')
    await to(edge + 2); box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await to(edge - 2); look('pressed, then narrowed to ' + (n - 1) + ' columns') }
  sc.style.paddingRight = sc.style.overflowY = ''; await frames()
  return JSON.stringify(out) })()`

/** On the open page, every "?" and every choice of buttons pressed: how many, those that left their place, and the cards
 *  split by a press. A few pixels are the card's own (a "?" beside its text, the page's scrollbar arriving); a page that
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
export const TIGHTEN = `(() => { document.getElementById('__loose').remove(); return '1' })()`
