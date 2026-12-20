// The Linux budget check's judge: each fault planted in one good run's steps must turn it red under its own name, and
// a run that measured nothing must never pass. The measuring itself is checked by the run's own planted freeze.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MEASURES, judge } from './judge.mjs'

const limits = JSON.parse(readFileSync(new URL('./limits.json', import.meta.url), 'utf8'))
const SCREENS = ['operate', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8']
const NAMES = Object.keys(limits.phases)

/** A run in which every measure reads its normal value. */
function good() {
  const phase = (name) => {
    const t = limits.phases[name] ?? limits.phases[limits.control]
    const on = limits.atLeast[name]?.screen ?? 'rtty'
    const look = (n) => ({ needs: t.needs.typical * n, snaps: 120 * n, rows: 200 * n, spots: t.spots.typical * n, created: t.created.typical * n, inserts: t.inserts.typical * n, errors: [], nodes: t.nodes.typical, decodes: 300, dialogs: [],
      hosts: SCREENS.map((v) => ({ v, hidden: v !== on, nodes: 300, list: v === on && on === 'rtty' ? 1100 : 0 })) })
    return { step: 'phase', name, before: look(1), after: look(2), memory: t.memory.typical, memory_raw: t.memory.typical + 250, colours: 700, main: t.main.typical, all: 9, wall: 30, pause: t.pause.typical, pause_wall: 0.2, load: 3 }
  }
  const cal = { step: 'calibration', main: 1 }
  return [{ step: 'engine', webkit: '2.52.6', cpus: 4, load: 1, system: 'Ubuntu 24.04', cpu: 'AMD EPYC', display: ':99', gdk: 'x11', wayland: null }, cal, cal, cal, ...NAMES.map(phase), { ...phase('control'), pause: 3 }, cal, cal, cal, { step: 'finished' }]
}
const run = (change = () => {}) => {
  const steps = good()
  return judge(change(steps, (name) => steps.find((s) => s.name === name)) ?? steps, limits)
}

describe('linux budget: the judge', () => {
  it('passes a normal run', () => {
    expect(run()).toMatchObject({ verdict: 'ok', over: [], unmeasured: [] })
  })

  const PLANT = {
    hidden: (p) => { p.after.hosts.find((h) => h.v === 'psk').list = 900 },
    nodes: (p, n) => { p.after.nodes = n },
    created: (p, n) => { p.after.created = p.before.created + n },
    inserts: (p, n) => { p.after.inserts = p.before.inserts + n },
    spots: (p, n) => { p.after.spots = p.before.spots + Math.ceil(n) },
    needs: (p, n) => { p.after.needs = p.before.needs + Math.ceil(n) },
    pause: (p, n) => { p.pause = n },
    main: (p, n) => { p.main = n },
    memory: (p, n) => { p.memory = n },
  }
  for (const name of NAMES) for (const measure of Object.keys(MEASURES)) {
    it(`${name}: ${measure} over its limit is red, and the message names it, the amount and where to look`, () => {
      const { typical, limit } = limits.phases[name][measure]
      expect(typical).toBeLessThanOrEqual(limit)
      const v = run((_, at) => PLANT[measure](at(name), limit * 1.01 + 0.001))
      expect(v.verdict).toBe('over')
      expect(v.over).toHaveLength(1)
      expect(v.over[0]).toContain(`${name}: ${MEASURES[measure][0]}`)
      expect(v.over[0]).toContain(`limit ${limit}`)
      expect(v.over[0]).toContain(MEASURES[measure][1])
      if (measure !== 'hidden') expect(run((_, at) => PLANT[measure](at(name), limit)).verdict).toBe('ok')
    })
  }

  it('the needs read at the poll\u2019s pace in a flood is red on every screen', () => {
    for (const name of NAMES) expect(run((_, at) => { at(name).after.needs = at(name).before.needs + 110 }).over.join(' ')).toContain(`${name}: reads of the needs`)
  })

  it('a slower machine moves the calibration and the times together, and stays green', () => {
    expect(run((steps) => steps.map((s) => ('main' in s ? { ...s, main: s.main * 3, pause: (s.pause ?? 0) * 3 } : s))).verdict).toBe('ok')
  })

  it('a page that never finishes is red as frozen when it was busy, and as not measured when it was idle', () => {
    const stuck = (main) => (steps) => [...steps.slice(0, 4), { step: 'stuck', name: NAMES[0], why: 'the work did not finish within 120 s', before: steps[4].before, main, all: main, wall: 120, pause: 38, pause_wall: 55, load: 9 }]
    const busy = run(stuck(89))
    expect(busy.verdict).toBe('over')
    expect(busy.over[0]).toContain('the window is frozen')
    expect(run(stuck(3)).verdict).toBe('unmeasured')
  })

  it('a freeze in the control alone is the control doing its work', () => {
    expect(run((steps) => steps.filter((s) => s.name !== 'control' && s.step !== 'finished').concat({ step: 'stuck', name: 'control', why: 'x', before: null, main: 100, wall: 120, pause: 60 })).verdict).toBe('ok')
  })

  const NOTHING = {
    'no steps at all': () => [],
    'the app never started': (steps) => [...steps.slice(0, 4), { step: 'broken', why: 'RuntimeError: did not load' }],
    'the harness broke after the last screen': (steps) => [...steps.slice(0, -1), { step: 'broken', why: 'the run did not end' }],
    'the run ended early': (steps) => steps.slice(0, -1),
    'no calibration': (steps) => steps.filter((s) => s.step !== 'calibration'),
    'one screen missing': (steps) => steps.filter((s) => s.name !== NAMES[1]),
    'the control missing': (steps) => steps.filter((s) => s.name !== 'control'),
    'the planted freeze not seen': (_, at) => { at('control').pause = 0.1 },
    'an empty window': (_, at) => { at(NAMES[0]).colours = 2 },
    'another screen than the one asked for': (_, at) => { at(NAMES[1]).after.hosts.forEach((h) => { h.hidden = h.v !== 'psk' }) },
    'empty lists on the screen that shows them': (_, at) => { at(NAMES[1]).after.hosts[1].list = 0 },
    'no decodes': (_, at) => { at(NAMES[0]).after.decodes = 0 },
    'a still waterfall': (_, at) => { at(NAMES[0]).after.rows = at(NAMES[0]).before.rows },
    'no polls': (_, at) => { at(NAMES[2]).after.snaps = at(NAMES[2]).before.snaps },
    'hidden screens that are not on the page': (_, at) => { at(NAMES[0]).after.hosts.splice(2) },
    'a dialog over the page before the work': (_, at) => { at(NAMES[1]).before.dialogs = ['Welcome to Nexus'] },
    'a dialog over the page after the work': (_, at) => { at(NAMES[2]).after.dialogs = ['Welcome to Nexus'] },
    'a dialog over the control': (_, at) => { at('control').after.dialogs = ['Welcome to Nexus'] },
    'a dialog over a screen that froze': (steps) => [...steps.slice(0, 4), { step: 'stuck', name: NAMES[0], why: 'x', before: { ...steps[4].before, dialogs: ['Welcome'] }, main: 100, all: 100, wall: 120, pause: 38, pause_wall: 55, load: 9 }],
    'no count of dialogs (a page that cannot say)': (_, at) => { delete at(NAMES[0]).after.dialogs },
    'no engine line': (steps) => steps.filter((s) => s.step !== 'engine'),
    'a window that could open on a Wayland desktop': (steps) => { steps[0].wayland = 'wayland-0' },
    'a window not forced onto X11': (steps) => { steps[0].gdk = 'wayland' },
    'memory read with no collection first (no reading after one)': (_, at) => { delete at(NAMES[1]).memory },
    'no count of the spots read (a page that cannot say)': (_, at) => { delete at(NAMES[0]).after.spots },
    'a flood of spots the screen that lists them never followed': (_, at) => { at(NAMES[1]).after.spots = at(NAMES[1]).before.spots + 3 },
  }
  it('a dialog over the page names itself, the screen and what it said', () => {
    const v = run((_, at) => { at(NAMES[1]).before.dialogs = ['Welcome to Nexus'] })
    expect(v.unmeasured.join(' ')).toMatch(new RegExp(`dialog covered the page.*${NAMES[1]}.*Welcome to Nexus`))
  })

  it('the log carries every number of the run, the engine and the machine first', () => {
    const v = run()
    expect(v.lines[0]).toBe('engine: WebKitGTK 2.52.6 on Ubuntu 24.04, AMD EPYC, 4 processors, load 1.0, display :99, GDK_BACKEND x11, WAYLAND_DISPLAY unset')
    for (const name of NAMES) expect(v.lines.join('\n')).toContain(`${name}: did: refreshes ${limits.phases[name].needs.typical}, polls 120, waterfall 200, colours 700`)
    for (const name of NAMES) expect(v.lines.join('\n')).toContain(`memory before the collection ${limits.phases[name].memory.typical + 250} MB`)
    expect(v.engine).toMatchObject({ webkit: '2.52.6', system: 'Ubuntu 24.04' })
  })

  for (const [what, change] of Object.entries(NOTHING)) it(`never passes without having measured: ${what}`, () => {
    const v = run(change)
    expect(v.verdict).toBe('unmeasured')
    expect(v.unmeasured.length).toBeGreaterThan(0)
  })
})
