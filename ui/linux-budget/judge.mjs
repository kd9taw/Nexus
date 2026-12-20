// What the Linux budget check makes of one run's steps (page.py's lines). Pure, so judge.test.mjs can plant every fault.
//
// Two verdicts are red and they are kept apart: 'over' (a measure broke its limit) and 'unmeasured' (the app did not
// start, drew nothing, or the check itself broke). Green needs every phase measured and the planted fault caught.

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const num = (n) => (n >= 100 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(2))

/** What each measure is, and where to look when it breaks. */
export const MEASURES = {
  hidden: ['rows in the lists of screens nobody sees', 'A hidden screen holds a Spots or Needed list. Screens stay mounted while hidden and must be handed empty lists: ui/src/features/selfFed/feeds.ts.'],
  nodes: ['elements on the page', 'More is drawn than before. Compare "nodes" per screen in steps.jsonl: a hidden screen, or a list drawn whole.'],
  created: ['elements made during the work', 'Something is built again instead of kept: a list without stable keys, or a component remounted on each refresh.'],
  inserts: ['elements put in or moved during the work', 'Rows are moved or built on each refresh. Look at sorting, keys, and lists drawn while hidden.'],
  spots: ['reads of the Spots list, its revision moving on every poll', 'The spots are read oftener than they can be seen: ui/src/features/spotFeed.ts reads them at most once a second while a list drawn from them is on show, and on the 15 s timer alone while none is.'],
  needs: ['reads of the needs, the Spots list\'s revision moving on every poll', 'The needs are read oftener than they change: ui/src/features/spotFeed.ts reads them at most once every 5 s on every screen, and at once after a contact.'],
  pause: ['longest pause, in calibrations', 'One piece of work blocks the window. First suspect: a new CSS rule with :has(), above all one whose argument tests an ancestor (`[hidden] *`), which makes WebKit restyle the whole page for every row that moves.'],
  main: ['processor time of the page\'s main thread, in calibrations', 'The same work costs more. Suspects: work done on every poll (300 ms) or waterfall row, layout forced in a loop, a costly CSS selector.'],
  memory: ['memory of the page process after a full garbage collection, MB', 'Lists kept for hidden screens, or something that is never let go.'],
}

const hiddenRows = (look) => look.hosts.filter((h) => h.hidden).reduce((n, h) => n + h.list, 0)

/** A dialog over the page (a first-start page, a prompt) means the screen under it was not what was measured. A count
 *  the page could not give is no better than one: never measured is never clear. */
function covered(name, look, when, unmeasured) {
  if (!look) return
  if (!Array.isArray(look.dialogs)) unmeasured.push(`the page did not say whether a dialog covered it ${when} the work of '${name}'`)
  else if (look.dialogs.length) unmeasured.push(`a dialog covered the page ${when} the work of '${name}', so the screen under it was not measured: ${look.dialogs.map((d) => `"${d}"`).join(', ')}`)
}

export function judge(steps, limits) {
  const lines = [], over = [], unmeasured = [], values = {}
  const engine = steps.find((s) => s.step === 'engine')
  const done = () => ({ verdict: unmeasured.length ? 'unmeasured' : over.length ? 'over' : 'ok', lines, over, unmeasured, values, engine })
  for (const s of steps) if (s.step === 'broken') unmeasured.push(`the check broke: ${s.why}`)
  // The engine and the machine first: limits set on one engine are read against another only by knowing which.
  if (!engine) unmeasured.push('the run did not say which engine it measured')
  else {
    lines.push(`engine: WebKitGTK ${engine.webkit} on ${engine.system}, ${engine.cpu}, ${engine.cpus} processors, load ${Number(engine.load).toFixed(1)}, display ${engine.display}, GDK_BACKEND ${engine.gdk}, WAYLAND_DISPLAY ${engine.wayland ?? 'unset'}`)
    // The window must open on the virtual screen alone, never on a desktop.
    if (engine.wayland || engine.gdk !== 'x11') unmeasured.push(`the window could have opened on a desktop: GDK_BACKEND ${engine.gdk}, WAYLAND_DISPLAY ${engine.wayland ?? 'unset'}`)
  }
  const cal = steps.filter((s) => s.step === 'calibration').map((s) => s.main)
  if (cal.length < 3 || !(median(cal) > 0)) {
    unmeasured.push('the calibration did not run')
    return done()
  }
  const unit = median(cal)
  lines.push(`calibration ${num(unit)} s of processor time (${cal.map(num).join(', ')})`)

  const check = (name, measure, value, how = '') => {
    values[`${name}: ${measure}`] = value
    const { typical, limit } = limits.phases[name][measure]
    const line = `${name}: ${MEASURES[measure][0]}: ${num(value)}${how}, limit ${limit} (normal ${typical})`
    lines.push(`${value > limit ? 'OVER ' : '  ok '} ${line}`)
    if (value > limit) over.push(`${line}. ${typical ? `That is ${num(value / typical)} times the normal amount. ` : ''}${MEASURES[measure][1]}`)
  }
  const stuck = (name) => {
    const s = steps.find((x) => x.step === 'stuck' && x.name === name)
    if (s) lines.push(`STUCK ${s.why}: main thread busy ${num(s.main)} s of ${num(s.wall)}, longest pause ${num(s.pause)} s`)
    return s
  }

  for (const name of Object.keys(limits.phases)) {
    const s = stuck(name)
    if (s) {
      covered(name, s.before, 'before', unmeasured)
      if (unmeasured.length) return done()
      // A page that worked all that time is too heavy. One that sat idle waits for something that never came.
      if (s.main < s.wall / 2) { unmeasured.push(`${s.why}, and the page was idle: the screen never came up, or the machine gave it no time`); return done() }
      over.push(`${s.why} (normal ${limits.normalSeconds} s), with the main thread busy ${num(s.main)} s of ${num(s.wall)}: the window is frozen. ${MEASURES.pause[1]}`)
      if (s.before) check(name, 'hidden', hiddenRows(s.before))
      check(name, 'pause', s.pause / unit, ` (${num(s.pause)} s)`)
      return done() // nothing after it was run
    }
    const p = steps.find((x) => x.step === 'phase' && x.name === name)
    if (!p) { unmeasured.push(`${name} was not measured`); continue }
    covered(name, p.before, 'before', unmeasured)
    covered(name, p.after, 'after', unmeasured)
    const shown = p.after.hosts.find((h) => !h.hidden)
    const floor = limits.atLeast[name]
    const did = { refreshes: p.after.needs - p.before.needs, polls: p.after.snaps - p.before.snaps, waterfall: p.after.rows - p.before.rows,
      colours: p.colours, decodes: p.after.decodes, list: shown?.list ?? 0, screens: p.after.hosts.length, spots: p.after.spots - p.before.spots }
    if (shown?.v !== floor.screen) unmeasured.push(`${name}: the screen shown was ${shown?.v ?? 'none'}, not ${floor.screen}`)
    for (const [k, least] of Object.entries(floor)) if (k !== 'screen' && !(did[k] >= least)) unmeasured.push(`${name}: ${k} ${did[k]}, at least ${least} needed: there was not enough on the screen to judge`)
    lines.push(`      ${name}: did: ${Object.entries(did).map(([k, n]) => `${k} ${n}`).join(', ')}`)
    if (p.after.errors.length) lines.push(`note  ${name}: errors on the page: ${p.after.errors.join(' | ')}`)
    check(name, 'hidden', hiddenRows(p.after))
    check(name, 'nodes', p.after.nodes)
    check(name, 'created', p.after.created - p.before.created)
    check(name, 'inserts', p.after.inserts - p.before.inserts)
    if (!Number.isInteger(did.spots)) unmeasured.push(`${name}: the page did not say how often it read the spots`)
    else check(name, 'spots', did.spots)
    // `refreshes` counts the reads of the needs; the floor above refuses a page that could not say.
    check(name, 'needs', did.refreshes)
    check(name, 'pause', p.pause / unit, ` (${num(p.pause)} s)`)
    check(name, 'main', p.main / unit, ` (${num(p.main)} s)`)
    // Memory read without a collection first moved by hundreds of MB on a busy machine, from where the reading fell in
    // the collector's cycle; page.py collects before it reads. A phase without that reading is not judged on a guess.
    if (!(p.memory > 0)) unmeasured.push(`${name}: memory after a garbage collection was not read`)
    else check(name, 'memory', p.memory)
    lines.push(`      ${name}: printed only: whole process ${num(p.all)} s, longest pause by the clock ${num(p.pause_wall)} s, ${num(p.wall)} s long, machine load ${num(p.load)}, memory before the collection ${num(p.memory_raw)} MB`)
  }

  // THE CONTROL: the CSS rule that froze 1.26.2, planted in the running page. It must go over the pause limit.
  const c = stuck('control') ?? steps.find((x) => x.step === 'phase' && x.name === 'control')
  const need = limits.phases[limits.control].pause.limit
  if (!c) unmeasured.push('the control (a planted freeze) was not measured')
  else {
    covered('control', c.before, 'before', unmeasured)
    if (c.after) covered('control', c.after, 'after', unmeasured)
    lines.push(`control: the planted freeze paused the page for ${num(c.pause / unit)} calibrations (${num(c.pause)} s), must pass ${need}`)
    if (!(c.pause / unit > need)) unmeasured.push(`CONTROL FAILED: a planted freeze read ${num(c.pause / unit)} calibrations, under the limit of ${need}: this check could not have gone red`)
  }
  if (!steps.some((s) => s.step === 'finished') && !steps.some((s) => s.step === 'stuck')) unmeasured.push('the run ended early')
  return done()
}
