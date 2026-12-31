// The Contests box names its source, in the real app, in real Chrome: `scripts/browser-probe --desktop contestbox`.
//
// On Conditions, in a side slot and in the bottom row at the floor (1366×768), and in a side slot in Larger text; and in
// Phone's and CW's box at the floor and full HD. With twenty contests:
//   (a) the line with the calendar's name stands whole at the box's bottom edge, one line high, and takes the press at its
//       middle, at the top of the list, in the middle and at the end. Whole is inside everything that clips it. On Phone
//       that holds as the screen opens; CW's box is below its column's fold at the floor and is brought into view first;
//   (b) no contest is lost for it: as many stand whole in the box as with the line away and the group headings at the
//       margins a browser gives them (the box before it had the line), and on Conditions the first one has risen by the
//       line's height;
//   (c) at the end of the list the last contest is clear of it.
// THE CONTROLS, run every time: the box clipping again (the line then stands at the list's end, out of sight) must be
// caught by (a), and the headings' old margins by (b).
//
// CONTESTBOX_SHOTS=<dir>: a picture of each box.
// exit: 0 every check held · 1 a red (a box that never drew is one), or a control that could not fail
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startApp } from './realapp.mjs'
import { FHD, FLOOR } from './sizes.mjs'

const STUB = `
export async function getContests(): Promise<any> { const n = Math.floor(Date.now() / 1000), h = 3600
  return Array.from({ length: 20 }, (_, i) => ({ name: i % 3 ? 'State QSO Party ' + i : 'Memorial Sprint and Activity Contest ' + i, startUnix: i < 2 ? n - h : n + i * 9 * h, endUnix: i < 2 ? n + 5 * h : n + i * 9 * h + 2 * h, url: 'https://www.contestcalendar.com/?ref=' + i })) }
`
const SEEN = Object.fromEntries(['tempo-onboarded', 'nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen', 'nexus.connect.chaseDefault.v1', 'nexus.connect.bestTimes.v1'].map((k) => [k, '1']))
const config = (slot) => JSON.stringify({ slots: { left1: 'advisory', left2: 'bandTiles', right1: 'chase', right2: 'outlook', bottom1: 'openings', bottom2: 'spacewx', bottom3: 'getout', [slot]: 'contests' }, tabs: {}, rotate: {}, overlays: {} })
const slot = (s, more = {}) => ({ 'nexus.connect.config': config(s), ...more })
const box = (view) => ({ [`nexus.panels.${view}.main`]: JSON.stringify({ v: 2, state: { box1: 'docked' }, share: {}, boxes: { box1: 'contests' } }) })
const CASES = [['side', 'connect', FLOOR, slot('right1')], ['bottom', 'connect', FLOOR, slot('bottom1')], ['side, Larger text', 'connect', FLOOR, slot('right1', { 'nexus-text-size': 'larger' })],
  ['Phone', 'phone', FLOOR, box('phone')], ['Phone, full HD', 'phone', FHD, box('phone')], ['CW', 'cw', FLOOR, box('cw')], ['CW, full HD', 'cw', FHD, box('cw')]]

const BODY = `[...document.querySelectorAll('.contest-pane')].find((e) => e.getClientRects().length)?.closest('.pane-body')`
const MEASURE = `(() => {
  const body = ${BODY}, list = body?.querySelector('.contest-pane'); if (!list) return null
  const B = body.getBoundingClientRect(), rows = [...list.querySelectorAll('li.cc-row')].map((e) => e.getBoundingClientRect())
  const a = list.querySelector('.cc-source a'), line = a?.parentElement.getBoundingClientRect(), A = a?.getBoundingClientRect()
  const shown = !!A && A.height > 0, hit = shown && document.elementFromPoint(A.left + A.width / 2, A.top + A.height / 2)
  let from = 0, to = innerHeight // what of the box is in sight: inside everything that clips it
  for (let e = list.parentElement; e; e = e.parentElement) if (getComputedStyle(e).overflowY !== 'visible') { const r = e.getBoundingClientRect(); from = Math.max(from, r.top); to = Math.min(to, r.bottom) }
  const end = shown ? Math.min(line.top, B.bottom) : B.bottom
  return { rows: rows.length, whole: rows.filter((r) => r.top >= B.top - 0.5 && r.bottom <= end + 0.5).length, first: rows[0].top - B.top + body.scrollTop, last: end - rows.at(-1).bottom,
    line: shown ? { text: a.textContent, h: line.height, oneLine: A.height < 2 * parseFloat(getComputedStyle(a).fontSize), inside: A.top >= from && A.bottom <= to + 0.5 && A.right <= B.right, hit: hit === a } : null }
})()`

const lineReds = (m) => !m.line ? ['the calendar is not named'] : [m.line.text !== 'WA7BNM Contest Calendar' && `it reads "${m.line.text}"`, !m.line.oneLine && 'it wraps', !m.line.inside && 'it is not whole inside the box', !m.line.hit && 'it does not take the press'].filter(Boolean)
const rowReds = (m, old, view) => [m.whole < old.whole && `${m.whole} contests stand whole, ${old.whole} without the line`, view === 'connect' && m.line && old.first - m.first < m.line.h && `the first contest rose ${(old.first - m.first).toFixed(1)} px for a line of ${m.line.h.toFixed(1)}`].filter(Boolean)

const reds = []
const app = await startApp('contestbox', { stub: STUB })
try {
  for (const [name, view, size, more] of CASES) {
    const red = (why) => { reds.push(why); console.error(`contestbox: RED (${name}): ${why}`) }
    const p = await app.openPage(view, size, { ...SEEN, ...more })
    const read = () => app.settle(p, MEASURE)
    const style = (css) => p.evaluate(`(() => { let s = document.getElementById('plant'); if (!s) { s = document.createElement('style'); s.id = 'plant'; document.head.append(s) } s.textContent = ${JSON.stringify(css)}; return 1 })()`)
    const OLD_MARGINS = '.cc-group-label { margin: 1.33em 0 !important }'
    await read()
    if (view === 'cw') await p.evaluate(`(() => { ${BODY}?.closest('.pane-frame').scrollIntoView({ block: 'end' }); return 1 })()`)
    const top = await read()
    if (!top || top.rows !== 20) { red(`the box never drew its twenty contests: ${JSON.stringify(top)}`); await p.close(); continue }
    if (process.env.CONTESTBOX_SHOTS) await writeFile(join(process.env.CONTESTBOX_SHOTS, `contestbox-${name.replace(/\W+/g, '-')}.png`), Buffer.from((await p.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    if (await p.evaluate(`!!document.querySelector('[role=dialog]')`)) red('a dialog covers the screen')
    lineReds(top).forEach((r) => red(`at the top, ${r}`))
    await style(`${OLD_MARGINS} .cc-source { display: none }`)
    const old = await read()
    rowReds(top, old, view).forEach(red)
    // The controls.
    await style(OLD_MARGINS)
    if (view === 'connect' && top.line && !rowReds(await read(), old, view).length) red('CONTROL: the old heading margins were not caught')
    await style('.contest-pane { overflow: hidden !important }')
    if (!lineReds(await read()).length) red('CONTROL: a line at the end of the list, out of sight, was not caught')
    await style('')
    for (const [where, at] of [['in the middle', 0.5], ['at the end', 1]]) {
      await p.evaluate(`(() => { const b = ${BODY}; b.scrollTop = (b.scrollHeight - b.clientHeight) * ${at}; return 1 })()`)
      const m = await read()
      lineReds(m).forEach((r) => red(`${where}, ${r}`))
      if (at === 1 && m.last < 0) red(`the last contest is ${(-m.last).toFixed(1)} px under the line`)
    }
    console.log(`contestbox: ${name}: ${top.whole} contests whole (${old.whole} before the line), the first at ${top.first.toFixed(1)} px (${old.first.toFixed(1)}), the line ${top.line?.h.toFixed(1)} px`)
    await p.close()
  }
} finally {
  await app.stop()
}
console.log(reds.length ? `contestbox: ${reds.length} RED` : 'contestbox: every check held')
process.exit(reds.length ? 1 : 0)
