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
    const look = (n) => ({ needs: 3 * n, snaps: 120 * n, rows: 200 * n, created: t.created.typical * n, inserts: t.inserts.typical * n, errors: [], nodes: t.nodes.typical, decodes: 300,
      hosts: SCREENS.map((v) => ({ v, hidden: v !== on, nodes: 300, list: v === on && on === 'rtty' ? 1100 : 0 })) })
    return { step: 'phase', name, before: look(1), after: look(2), memory: t.memory.typical, colours: 700, main: t.main.typical, all: 9, wall: 30, pause: t.pause.typical, pause_wall: 0.2, load: 3 }
  }
  const cal = { step: 'calibration', main: 1 }
  return [{ step: 'engine', webkit: '2.52.6', cpus: 4, load: 1 }, cal, cal, cal, ...NAMES.map(phase), { ...phase('control'), pause: 3 }, cal, cal, cal, { step: 'finished' }]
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
  }
  for (const [what, change] of Object.entries(NOTHING)) it(`never passes without having measured: ${what}`, () => {
    const v = run(change)
    expect(v.verdict).toBe('unmeasured')
    expect(v.unmeasured.length).toBeGreaterThan(0)
  })
})
