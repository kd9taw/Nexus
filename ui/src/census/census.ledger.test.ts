// THE CENSUS CONTRACT'S OWN TESTS: planted UIs and ledgers against compareCensus and validateLedger
// (census.ledger.ts), so the contract the shards enforce is proven on the cases it exists for without
// rendering the App: a lost control fails, a moved one with a correct row passes, a row cannot hide a
// lost count, a removal needs a recorded yes, and a same-count swap of a numeric label is caught.
import { describe, expect, it } from 'vitest'
import { compareCensus, validateLedger, type Key, type Row } from './census.ledger'
import { normalise, type Entry } from './census.plan'

const MINE = new Set(['operate|capable'])
const key = (name: string, state = 'capable', role = 'button'): Key => ({ section: 'operate', state, role, name, shortcut: '' })
const entry = (name: string, count = 1, state = 'capable', role = 'button'): Entry => ({ ...key(name, state, role), count })
const row = (from: Key, kind: Row['kind'], to: Key[] | null, extra: Partial<Row> = {}): Row => ({ from, kind, to, note: 'planted', ...extra })

/** The verdict for a manifest `want`, a UI `got` and a raw ledger (validated as the shards validate it). */
function verdict(want: Entry[], got: Entry[], rows: unknown[] = []) {
  return compareCensus(want, got, want, validateLedger({ rows }, want), MINE)
}
const BASE = [entry('Stop TX'), entry('Tune'), entry('Band chip', 3)]

describe('the census contract (compareCensus)', () => {
  it('passes the UI that matches the manifest, with nothing to report', () => {
    const v = verdict(BASE, BASE)
    expect(v.problems).toEqual([])
    expect(v.notices).toEqual([])
    expect(v.manifest).toEqual(BASE)
  })

  it('fails a removal with no row, naming it MISSING as a control the operator lost', () => {
    const v = verdict(BASE, BASE.filter((e) => e.name !== 'Tune'))
    expect(v.problems.join('\n')).toMatch(/MISSING[\s\S]*lost[\s\S]*operate · capable · button "Tune" ×1/)
  })

  it('passes a moved control with a correct row, and writes the manifest with the old entry kept and the target not added', () => {
    const got = [entry('Stop TX'), entry('Band chip', 3), entry('Tune', 1, 'capable › menu: More')]
    const v = verdict(BASE, got, [row(key('Tune'), 'folded', [key('Tune', 'capable › menu: More')])])
    expect(v.problems).toEqual([])
    expect(v.manifest).toEqual(BASE)
  })

  it('fails a moved control whose row points at a target the UI does not have', () => {
    const got = [entry('Stop TX'), entry('Band chip', 3)]
    const v = verdict(BASE, got, [row(key('Tune'), 'moved', [key('Tune', 'capable › menu: More')])])
    expect(v.problems.join('\n')).toMatch(/LEDGER TARGET MISSING[\s\S]*moved operate · capable · button "Tune" → operate · capable › menu: More · button "Tune"/)
  })

  it('fails a dropped chip under a mapped key: the count follows the control through its row', () => {
    const got = [entry('Stop TX'), entry('Tune'), entry('Band', 2, 'capable › open: Bands')]
    const v = verdict(BASE, got, [row(key('Band chip'), 'renamed', [key('Band', 'capable › open: Bands')])])
    expect(v.problems.join('\n')).toMatch(/COUNT SHORT[\s\S]*"Band" ×2, needs ×3/)
  })

  it('fails a dropped chip that never moved (count below the manifest)', () => {
    const v = verdict(BASE, [entry('Stop TX'), entry('Tune'), entry('Band chip', 2)])
    expect(v.problems.join('\n')).toMatch(/COUNT SHORT[\s\S]*"Band chip" ×2, needs ×3 \(manifest ×3\)/)
  })

  it('counts two controls moved onto one key together, so the target cannot stand in for both', () => {
    const want = [entry('A'), entry('B'), entry('C')]
    const rows = [row(key('A'), 'moved', [key('C')]), row(key('B'), 'moved', [key('C')])]
    expect(verdict(want, [entry('C', 2)], rows).problems.join('\n')).toMatch(/"C" ×2, needs ×3/)
    expect(verdict(want, [entry('C', 3)], rows).problems).toEqual([])
  })

  it('lets merged controls share their target: it needs the largest count merged into it, not the sum', () => {
    const want = [entry('Mode chip', 3), entry('Sub-mode chip', 3)]
    const rows = [row(key('Mode chip'), 'merged', [key('Mode')]), row(key('Sub-mode chip'), 'merged', [key('Mode')])]
    expect(verdict(want, [entry('Mode', 3)], rows).problems).toEqual([])
    expect(verdict(want, [entry('Mode', 2)], rows).problems.join('\n')).toMatch(/COUNT SHORT[\s\S]*"Mode" ×2, needs ×3/)
  })

  it('checks a control spread over two places against their combined count', () => {
    const rows = [row(key('Band chip'), 'moved', [key('Band chip', 'capable › menu: Bands'), key('Band chip', 'capable › open: More')])]
    const two = (a: number, b: number) => [entry('Stop TX'), entry('Tune'), entry('Band chip', a, 'capable › menu: Bands'), entry('Band chip', b, 'capable › open: More')]
    expect(verdict(BASE, two(2, 1), rows).problems).toEqual([])
    expect(verdict(BASE, two(1, 1), rows).problems.join('\n')).toMatch(/×1 of ×3 not found/)
  })

  it('passes an agreed removal and keeps its entry in the manifest', () => {
    const v = verdict(BASE, BASE.filter((e) => e.name !== 'Tune'), [row(key('Tune'), 'removed', null, { approved: 'maintainer, in review' })])
    expect(v.problems).toEqual([])
    expect(v.manifest).toEqual(BASE)
  })

  it('reports a NEW control without failing, and the regenerated manifest picks it up', () => {
    const v = verdict(BASE, [...BASE, entry('Hold Tx')])
    expect(v.problems).toEqual([])
    expect(v.notices.join('\n')).toMatch(/NEW[\s\S]*"Hold Tx" ×1/)
    expect(v.manifest).toContainEqual(entry('Hold Tx'))
  })

  it('catches a same-count swap of a numeric label: a name that is only a whole number and its unit is kept', () => {
    // The UI scale's 110% option replaced by 125%: the same count of buttons, a different control.
    const want = [entry(normalise('110%'), 1, 'capable › tab: Appearance')]
    const got = [entry(normalise('125%'), 1, 'capable › tab: Appearance')]
    expect(verdict(want, got).problems.join('\n')).toMatch(/MISSING[\s\S]*"110%"/)
    for (const label of ['500 Hz', '12 dB', '25 mi', '-10 dB']) expect(normalise(label)).toBe(label)
  })

  it('still takes the data out of a longer name and out of a measured decimal', () => {
    expect(normalise('Tune up 100 Hz')).toBe('Tune up <n> Hz')
    expect(normalise('ATT 12 dB')).toBe('ATT <n> dB')
    expect(normalise('14.074MHz')).toBe('<n>MHz')
  })
})

describe('the ledger file (validateLedger)', () => {
  const ok = (r: Row) => () => validateLedger({ rows: [r] }, BASE)

  it('accepts a well-formed row of each kind', () => {
    const rows = [
      row(key('Stop TX'), 'moved', [key('Stop TX', 'capable › open: Dock')]),
      row(key('Tune'), 'removed', null, { approved: 'maintainer, in review' }),
      row(key('Band chip'), 'merged', [key('Band')]),
    ]
    expect(validateLedger({ rows }, BASE)).toHaveLength(3)
  })

  it('fails a removal without the maintainer\'s recorded yes', () => {
    expect(ok(row(key('Tune'), 'removed', null))).toThrow(/a removal needs "approved"/)
    expect(ok(row(key('Tune'), 'removed', null, { approved: '  ' }))).toThrow(/a removal needs "approved"/)
  })

  it('fails a stale row: its "from" is not in the manifest', () => {
    expect(ok(row(key('Tune up'), 'moved', [key('Tune')]))).toThrow(/stale/)
  })

  it('fails an unknown kind', () => {
    expect(ok(row(key('Tune'), 'hidden' as Row['kind'], [key('Tune', 'capable › menu: More')]))).toThrow(/unknown kind "hidden"/)
  })

  it('fails two rows for one control', () => {
    const r = row(key('Tune'), 'moved', [key('Tune', 'capable › menu: More')])
    expect(() => validateLedger({ rows: [r, r] }, BASE)).toThrow(/a second row for the same "from"/)
  })

  it('fails a target outside the census\'s jobs, a target spread over two jobs, and a row with no target', () => {
    expect(ok(row(key('Tune'), 'moved', [{ ...key('Tune'), section: 'nowhere' }]))).toThrow(/in no census job/)
    expect(ok(row(key('Tune'), 'moved', [key('Tune', 'capable › menu: More'), key('Tune', 'bare')]))).toThrow(/spans two census jobs/)
    expect(ok(row(key('Tune'), 'moved', []))).toThrow(/"to" must list/)
  })

  it('fails a key that carries a count (copied from a manifest line whole)', () => {
    expect(ok(row({ ...key('Tune'), count: 1 } as Key, 'moved', [key('Tune', 'capable › menu: More')]))).toThrow(/a key has no count/)
  })
})
