// THE CENSUS CONTRACT'S OWN TESTS: planted UIs and ledgers against compareCensus and validateLedger
// (census.ledger.ts), and planted command lines against the generator, so the contract the shards
// enforce is proven on the cases it exists for without rendering the App: a lost control fails, a moved
// one with a correct row passes, a row cannot hide a lost count, a removal or merge needs a recorded
// yes, each kind changes only what it may, a cut manifest or a partial or unchecked regeneration is
// refused, and a same-count swap of a numeric label is caught.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compareCensus, validateLedger, type Approval, type Key, type Row } from './census.ledger'
import { MANIFEST_PATH, normalise, type Entry } from './census.plan'

const MINE = new Set(['operate|capable'])
const YES: Approval = { by: 'maintainer', on: '2026-11-19', where: 'planted for the test' }
const key = (name: string, state = 'capable', role = 'button'): Key => ({ section: 'operate', state, role, name, shortcut: '' })
const entry = (name: string, count = 1, state = 'capable', role = 'button'): Entry => ({ ...key(name, state, role), count })
const row = (from: Key, kind: Row['kind'], to: Key[] | null, extra: Record<string, unknown> = {}): Row => ({ from, kind, to, note: 'planted', ...extra }) as Row

/** The verdict for a manifest `want`, a UI `got` and a raw ledger (validated as the shards validate
 *  it); `fails` is what a plain shard run fails on. */
function verdict(want: Entry[], got: Entry[], rows: unknown[] = [], opts: { rebase?: boolean; mine?: Set<string> } = {}) {
  const v = compareCensus(want, got, want, validateLedger({ rows }, want), opts.mine ?? MINE, { rebase: opts.rebase })
  return { ...v, fails: [...v.losses, ...v.problems].join('\n') }
}
const BASE = [entry('Stop TX'), entry('Tune'), entry('Band chip', 3)]

describe('the census contract (compareCensus)', () => {
  it('passes the UI that matches the manifest, with nothing to report', () => {
    const v = verdict(BASE, BASE)
    expect(v.fails).toBe('')
    expect(v.notices).toEqual([])
    expect(v.manifest).toEqual(BASE)
  })

  it('fails a removal with no row, naming it MISSING as a control the operator lost', () => {
    expect(verdict(BASE, BASE.filter((e) => e.name !== 'Tune')).fails).toMatch(/MISSING[\s\S]*lost[\s\S]*operate · capable · button "Tune" ×1/)
  })

  it('passes a folded control with a correct row, and writes the manifest with the old entry kept and the target not added', () => {
    const got = [entry('Stop TX'), entry('Band chip', 3), entry('Tune', 1, 'capable › menu: More')]
    const v = verdict(BASE, got, [row(key('Tune'), 'folded', [key('Tune', 'capable › menu: More')])])
    expect(v.fails).toBe('')
    expect(v.manifest).toEqual(BASE)
  })

  it('maps an unnamed control: the manifest keys a control with no accessible name by an empty name', () => {
    // A select with no label reads as name "". It is still a control the operator can lose, so the
    // ledger must be able to say where it went.
    const want = [entry('Stop TX'), entry('', 1, 'capable', 'combobox')]
    const got = [entry('Stop TX'), entry('', 1, 'capable › tab: JS8', 'combobox')]
    const v = verdict(want, got, [row(key('', 'capable', 'combobox'), 'moved', [key('', 'capable › tab: JS8', 'combobox')])])
    expect(v.losses).toEqual([])
    expect(v.problems).toEqual([])
  })

  it('refuses a rename of an unnamed key that stands for more than one control', () => {
    const want = [entry('Stop TX'), entry('', 2, 'capable', 'combobox')]
    expect(() => validateLedger({ rows: [row(key('', 'capable', 'combobox'), 'renamed', [key('Mode', 'capable', 'combobox')])] }, want)).toThrow(/2 unnamed controls under one key/)
    // Naming where each of the two went is a full account.
    expect(() =>
      validateLedger({ rows: [row(key('', 'capable', 'combobox'), 'renamed', [key('Mode', 'capable', 'combobox'), key('Band', 'capable', 'combobox')])] }, want),
    ).not.toThrow()
    // One unnamed control renamed is fine.
    const one = [entry('Stop TX'), entry('', 1, 'capable', 'combobox')]
    expect(() => validateLedger({ rows: [row(key('', 'capable', 'combobox'), 'renamed', [key('Mode', 'capable', 'combobox')])] }, one)).not.toThrow()
  })

  it('fails a moved control whose row points at a target the UI does not have', () => {
    const v = verdict(BASE, [entry('Stop TX'), entry('Band chip', 3)], [row(key('Tune'), 'moved', [key('Tune', 'capable › menu: More')])])
    expect(v.fails).toMatch(/LEDGER TARGET MISSING[\s\S]*moved operate · capable · button "Tune" → operate · capable › menu: More · button "Tune"/)
  })

  it('fails a dropped chip under a mapped key: the count follows the control through its row', () => {
    const got = [entry('Stop TX'), entry('Tune'), entry('Band', 2, 'capable › open: Bands')]
    expect(verdict(BASE, got, [row(key('Band chip'), 'renamed', [key('Band', 'capable › open: Bands')])]).fails).toMatch(/COUNT SHORT[\s\S]*"Band" ×2, needs ×3/)
  })

  it('fails a dropped chip that never moved (count below the manifest)', () => {
    expect(verdict(BASE, [entry('Stop TX'), entry('Tune'), entry('Band chip', 2)]).fails).toMatch(/MISSING[\s\S]*"Band chip" ×2, needs ×3 \(manifest ×3\)/)
  })

  it('counts two controls renamed onto one key together, so the target cannot stand in for both', () => {
    const want = [entry('A'), entry('B'), entry('C')]
    const rows = [row(key('A'), 'renamed', [key('C')]), row(key('B'), 'renamed', [key('C')])]
    expect(verdict(want, [entry('C', 2)], rows).fails).toMatch(/"C" ×2, needs ×3/)
    expect(verdict(want, [entry('C', 3)], rows).fails).toBe('')
  })

  it('lets agreed merged controls share their target: it needs the largest count merged into it', () => {
    const want = [entry('Mode chip', 3), entry('Sub-mode chip', 3)]
    const rows = [row(key('Mode chip'), 'merged', [key('Mode')], { approved: YES }), row(key('Sub-mode chip'), 'merged', [key('Mode')], { approved: YES })]
    const v = verdict(want, [entry('Mode', 3)], rows)
    expect(v.fails).toBe('')
    expect(v.notices.join('\n')).toMatch(/AGREED REMOVALS AND MERGES \(2\)[\s\S]*merged operate · capable · button "Mode chip" → [^\n]*"Mode" — yes from the maintainer on 2026-11-19 \(planted for the test\)/)
    expect(verdict(want, [entry('Mode', 2)], rows).fails).toMatch(/COUNT SHORT[\s\S]*"Mode" ×2, needs ×3/)
  })

  it('lists every rename on every run', () => {
    const v = verdict(BASE, [entry('Stop TX'), entry('Tune'), entry('Bands', 3)], [row(key('Band chip'), 'renamed', [key('Bands')])])
    expect(v.fails).toBe('')
    expect(v.notices.join('\n')).toMatch(/RENAMED \(1\):\n {2}operate · capable · button "Band chip" → operate · capable · button "Bands"/)
  })

  it('checks a control spread over two places against their combined count', () => {
    const rows = [row(key('Band chip'), 'moved', [key('Band chip', 'capable › menu: Bands'), key('Band chip', 'capable › open: More')])]
    const two = (a: number, b: number) => [entry('Stop TX'), entry('Tune'), entry('Band chip', a, 'capable › menu: Bands'), entry('Band chip', b, 'capable › open: More')]
    expect(verdict(BASE, two(2, 1), rows).fails).toBe('')
    expect(verdict(BASE, two(1, 1), rows).fails).toMatch(/×1 of ×3 not found/)
  })

  it('follows one of two same-named controls that moved while the other stayed, and still fails if either is lost', () => {
    const want = [entry('Refresh', 2)]
    const rows = [row(key('Refresh'), 'moved', [key('Refresh'), key('Refresh', 'capable › tab: Sound')])]
    const both = [entry('Refresh'), entry('Refresh', 1, 'capable › tab: Sound')]
    expect(verdict(want, both, rows).fails).toBe('')
    expect(verdict(want, both.slice(0, 1), rows).fails).toMatch(/LEDGER TARGET MISSING/)
    expect(verdict(want, both.slice(1), rows).fails).toMatch(/LEDGER TARGET MISSING/)
    // Alone, or for a key that is one control, the key as its own "to" says nothing went anywhere.
    expect(() => validateLedger({ rows: [row(key('Refresh'), 'moved', [key('Refresh')])] }, want)).toThrow(/is the "from" itself/)
    expect(() => validateLedger({ rows }, [entry('Refresh', 1)])).toThrow(/is the "from" itself/)
  })

  it('passes an agreed removal, lists it on every run, and keeps its entry in the manifest', () => {
    const v = verdict(BASE, BASE.filter((e) => e.name !== 'Tune'), [row(key('Tune'), 'removed', null, { approved: YES })])
    expect(v.fails).toBe('')
    expect(v.notices.join('\n')).toMatch(/AGREED REMOVALS AND MERGES \(1\)[\s\S]*removed operate · capable · button "Tune" — yes from the maintainer on 2026-11-19/)
    expect(v.manifest).toEqual(BASE)
  })

  it('fails a removed control still on screen with fewer than the manifest lists (a partial loss)', () => {
    const rows = [row(key('Band chip'), 'removed', null, { approved: YES })]
    const partial = [entry('Stop TX'), entry('Tune'), entry('Band chip', 2)]
    expect(verdict(BASE, partial, rows).fails).toMatch(/PARTIAL REMOVAL[\s\S]*"Band chip" ×2 \(manifest ×3\)/)
    const whole = verdict(BASE, BASE, rows)
    expect(whole.fails).toBe('')
    expect(whole.notices.join('\n')).toMatch(/MAPPED BUT STILL SHOWN[\s\S]*removed operate · capable · button "Band chip"/)
  })

  it('fails a job the manifest has no entries for (a cut manifest), except in a rebase', () => {
    const mine = new Set(['operate|capable', 'operate|bare'])
    const got = [...BASE, entry('Stop TX', 1, 'bare')]
    expect(verdict(BASE, got, [], { mine }).fails).toMatch(/NO MANIFEST ENTRIES for 1 job[\s\S]*operate in the bare fixture/)
    expect(verdict(BASE, got, [], { mine, rebase: true }).problems).toEqual([])
  })

  it('in a rebase, counts and lists the entries it drops or lowers instead of failing them, and keeps mapped entries', () => {
    const rows = [row(key('Tune'), 'folded', [key('Tune', 'capable › menu: More')])]
    const got = [entry('Band chip', 2), entry('Tune', 1, 'capable › menu: More'), entry('Stop', 1)]
    const v = compareCensus(BASE, got, BASE, validateLedger({ rows }, BASE), MINE, { rebase: true })
    expect(v.problems).toEqual([])
    expect(v.lost).toBe(2)
    expect(v.losses.join('\n')).toMatch(/"Stop TX" ×1[\s\S]*"Band chip" ×2, needs ×3/)
    expect(v.manifest).toEqual([entry('Tune'), entry('Band chip', 2), entry('Stop', 1)])
  })

  it('reports a NEW control without failing, and the regenerated manifest picks it up', () => {
    const v = verdict(BASE, [...BASE, entry('Hold Tx')])
    expect(v.fails).toBe('')
    expect(v.notices.join('\n')).toMatch(/NEW[\s\S]*"Hold Tx" ×1/)
    expect(v.manifest).toContainEqual(entry('Hold Tx'))
  })

  it('catches a same-count swap of a numeric label: a name that is only a whole number and its unit is kept', () => {
    // The UI scale's 110% option replaced by 125%: the same count of buttons, a different control.
    const want = [entry(normalise('110%'), 1, 'capable › tab: Appearance')]
    const got = [entry(normalise('125%'), 1, 'capable › tab: Appearance')]
    expect(verdict(want, got).fails).toMatch(/MISSING[\s\S]*"110%"/)
    for (const label of ['500 Hz', '12 dB', '25 mi', '-10 dB']) expect(normalise(label)).toBe(label)
  })

  it('still takes the data out of a longer name and out of a measured decimal', () => {
    expect(normalise('Tune up 100 Hz')).toBe('Tune up <n> Hz')
    expect(normalise('ATT 12 dB')).toBe('ATT <n> dB')
    expect(normalise('14.074MHz')).toBe('<n>MHz')
    // The link to this build's source code is the same control in the next commit.
    expect(normalise('https://github.com/kd9taw/Nexus/tree/5f84fa1db')).toBe('https://github.com/kd9taw/Nexus/tree/<commit>')
  })
})

describe('the ledger file (validateLedger)', () => {
  const check = (...rows: Row[]) => () => validateLedger({ rows }, BASE)

  it('accepts a well-formed row of each kind', () => {
    const rows = [
      row(key('Stop TX'), 'moved', [key('Stop TX', 'bare')]),
      row(key('Tune'), 'folded', [key('Tune', 'capable › open: Dock')]),
      row(key('Band chip'), 'renamed', [key('Bands')]),
    ]
    expect(validateLedger({ rows }, BASE)).toHaveLength(3)
    const merges = [row(key('Stop TX'), 'merged', [key('TX')], { approved: YES }), row(key('Tune'), 'merged', [key('TX')], { approved: YES })]
    expect(validateLedger({ rows: [...merges, row(key('Band chip'), 'removed', null, { approved: YES })] }, BASE)).toHaveLength(3)
  })

  it('fails a removal without the maintainer\'s recorded yes, or with a yes that is not the recorded form', () => {
    expect(check(row(key('Tune'), 'removed', null))).toThrow(/a removal needs "approved"/)
    expect(check(row(key('Tune'), 'removed', null, { approved: 'y' }))).toThrow(/a removal needs "approved"/)
    expect(check(row(key('Tune'), 'removed', null, { approved: { ...YES, by: 'someone' } }))).toThrow(/"by" must be "maintainer"/)
    expect(check(row(key('Tune'), 'removed', null, { approved: { ...YES, on: '2026-02-30' } }))).toThrow(/"on" must be the date/)
    expect(check(row(key('Tune'), 'removed', null, { approved: { ...YES, where: ' ' } }))).toThrow(/"where" must say/)
  })

  it('fails a merge without approval, a merge with one source, and a merge into a control that keeps its key', () => {
    const two = (extra: Record<string, unknown>) => [row(key('Stop TX'), 'merged', [key('TX')], extra), row(key('Tune'), 'merged', [key('TX')], extra)]
    expect(check(...two({}))).toThrow(/a merge needs "approved"/)
    expect(check(row(key('Stop TX'), 'merged', [key('TX')], { approved: YES }))).toThrow(/only one control merges into/)
    expect(check(row(key('Stop TX'), 'merged', [key('Tune')], { approved: YES }))).toThrow(/a control the manifest already lists/)
  })

  it('fails a change its kind does not allow', () => {
    expect(check(row(key('Tune'), 'moved', [key('Tune up', 'bare')]))).toThrow(/a moved control keeps its role, name and shortcut/)
    expect(check(row(key('Tune'), 'moved', [{ ...key('Tune', 'bare'), shortcut: 'Alt+T' }]))).toThrow(/a moved control keeps its role, name and shortcut/)
    expect(check(row(key('Tune'), 'folded', [key('Tune', 'bare')]))).toThrow(/must be in a deeper state/)
    expect(check(row(key('Tune'), 'folded', [key('Tune up', 'capable › menu: More')]))).toThrow(/a folded control keeps its role/)
    expect(check(row(key('Tune'), 'renamed', [key('Tune', 'bare')]))).toThrow(/that is "moved"/)
    expect(check(row(key('Tune'), 'moved', [key('Tune', 'bare')], { approved: YES }))).toThrow(/"approved" belongs only on a removal or a merge/)
  })

  it('fails a "to" that is another row\'s "from": a lost control cannot hide under a removal\'s yes', () => {
    const removed = row(key('Stop TX'), 'removed', null, { approved: YES })
    expect(check(removed, row(key('Tune'), 'renamed', [key('Stop TX')]))).toThrow(/its "to" operate · capable · button "Stop TX" is the "from" of a removed row/)
    expect(check(row(key('Stop TX'), 'moved', [key('Stop TX', 'bare')]), row(key('Tune'), 'renamed', [key('Stop TX')]))).toThrow(/is the "from" of a moved row/)
  })

  it('fails an approval dated later than today', () => {
    const later = (on: string, today: string) => () => validateLedger({ rows: [row(key('Tune'), 'removed', null, { approved: { ...YES, on } })] }, BASE, today)
    expect(later('2026-11-20', '2026-11-19')).toThrow(/later than today \(2026-11-19\)/)
    expect(later('2026-11-19', '2026-11-19')).not.toThrow()
    expect(check(row(key('Tune'), 'removed', null, { approved: { ...YES, on: '2999-01-01' } }))).toThrow(/later than today/)
  })

  it('fails a stale row: its "from" is not in the manifest', () => {
    expect(check(row(key('Tune up'), 'moved', [key('Tune up', 'bare')]))).toThrow(/stale/)
  })

  it('fails an unknown kind', () => {
    expect(check(row(key('Tune'), 'hidden' as Row['kind'], [key('Tune', 'capable › menu: More')]))).toThrow(/unknown kind "hidden"/)
  })

  it('fails two rows for one control', () => {
    const r = row(key('Tune'), 'moved', [key('Tune', 'bare')])
    expect(check(r, r)).toThrow(/a second row for the same "from"/)
  })

  it('fails a target outside the census\'s jobs, a target spread over two jobs, and a row with no target', () => {
    expect(check(row(key('Tune'), 'moved', [{ ...key('Tune'), section: 'nowhere' }]))).toThrow(/in no census job/)
    expect(check(row(key('Tune'), 'moved', [key('Tune', 'capable › menu: More'), key('Tune', 'bare')]))).toThrow(/spans two census jobs/)
    expect(check(row(key('Tune'), 'moved', []))).toThrow(/"to" must list/)
  })

  it('fails a key that carries a count (copied from a manifest line whole)', () => {
    expect(check(row({ ...key('Tune'), count: 1 } as Key, 'moved', [key('Tune', 'bare')]))).toThrow(/a key has no count/)
  })
})

describe('the generator (census/generate.mjs) refuses a partial or unchecked regeneration before it runs', () => {
  const generate = (args: string[], env: Record<string, string> = {}) => {
    const rest = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NEXUS_CENSUS_')))
    return spawnSync(process.execPath, ['census/generate.mjs', ...args], { cwd: process.cwd(), env: { ...rest, ...env }, encoding: 'utf8' })
  }
  const before = readFileSync(MANIFEST_PATH, 'utf8')

  it('refuses a vitest filter that would run part of the shards', () => {
    for (const filter of [['--shard=1/10'], ['-t', 'shard'], ['census.shard3']]) {
      const r = generate(filter)
      expect(r.status).toBe(2)
      expect(r.stderr).toMatch(/refusing vitest argument\(s\)[\s\S]*the manifest is unchanged/)
    }
  })

  it('refuses a rebase that does not name how many entries it drops', () => {
    for (const flag of ['1', 'yes', 'drops:', 'drops:x']) {
      const r = generate([], { NEXUS_CENSUS_REBASE: flag })
      expect(r.status).toBe(2)
      expect(r.stderr).toMatch(/is not drops:<n>/)
    }
    expect(readFileSync(MANIFEST_PATH, 'utf8')).toBe(before)
  })
})
