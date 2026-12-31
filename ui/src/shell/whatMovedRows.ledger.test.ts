// THE WELCOME'S TABLE AGAINST THE MOVES LEDGER. The redesign's ledger (ui/census/ledger.json, held to the
// UI by the census shards) records every control that changed place, each with the reason in `note`.
// The welcome screen's "Where things went" (shell/whatMovedRows.ts) tells the operator the same moves in
// words, so the two are held together here:
//
//   · every reason the ledger gives for a control standing somewhere else (kind `moved`), behind a
//     click (`folded`) or joined into one (`merged`) is covered by a row of the table, or by a stated
//     reason it needs none;
//   · so a control moved later, with a new ledger reason and no row, is a red test;
//   · and no cover is stale: each still matches a ledger row, and names a row the table has.
//
// COVERAGE IS PER REASON, NOT PER CONTROL: a cover matches a ledger row by a piece of its `note`, so a
// control moved later whose row reuses the words of a reason already covered passes here unseen. That
// is by design (the table tells moves in words, one row per reason); a new move that needs its own
// row needs its own words in the ledger.
//
// A `renamed` row is a control under a new name and a `removed` one is gone: the ledger's own kinds for
// what is not a change of place, and the table is not a list of names.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EN } from '../i18n'
import { MOVED_GROUPS, MOVED_ROWS } from './whatMovedRows'

interface LedgerRow {
  kind: string
  note: string
}
const LEDGER = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'census', 'ledger.json')
const ledger = (JSON.parse(readFileSync(LEDGER, 'utf8')) as { rows: LedgerRow[] }).rows
const PLACE_KINDS = new Set(['moved', 'folded', 'merged'])

/** A ledger reason (the words its note carries) and the table row that tells it, or why none does. */
type Cover = { note: string } & ({ row: string } | { none: string })
const COVERS: Cover[] = [
  { note: 'The rail drew every section', row: 'nav' },
  { note: "Logbook's header carried every log tool", row: 'logtools' },
  { note: "now stands in the toolbar's", row: 'logtools' },
  { note: 'Tx1-Tx6 machine and its DX boxes stand in the dock', row: 'txrows' },
  { note: "The radio line's tier group", row: 'tiers' },
  { note: "FT's tier pills", row: 'tiers' },
  { note: "The radio line's More modes menu ends with Tempo's two tiers", row: 'tiers' },
  { note: 'The Spot a callsign dialog is the same one', row: 'radioTools' },
  { note: 'RIT and XIT', row: 'ritxit' },
  { note: 'The Digital tab split into six tabs', row: 'digital' },
  { note: 'Settings is sorted by what an operator wants to do, in 23 pages', row: 'pages' },
  { note: 'Settings opens on My station', row: 'pages' },
  { note: 'The Conditions boards were recomposed', row: 'conditions' },
  { note: "A tab of the Propagation board's", row: 'conditions' },
  { note: 'Best times is a box of its own', row: 'conditions' },
  { note: 'Satellite Passes is a box', row: 'conditions' },
  { note: 'The same menu', row: 'conditions' },
  { note: "An announced operation's page is in the selected operation's panel", row: 'dxped' },
  { note: "The Sked band's controls", row: 'sked' },
  { note: '2m joined the always-on band chips', none: 'One chip where two tabs each drew their own, in the same row: nothing to find.' },
  { note: 'The setup wizard gained a Layout step', none: "The setup wizard's own step count: a new install's, with nothing to unlearn." },
  { note: 'The pass row the detail opens from now reads its time in UTC and local', none: "The same controls in the same place, reached from a pass row whose name now carries both times: nothing to find." },
  { note: 'Same control, reached by the same click. The text on screen is written in American spelling now', none: 'The same control in the same place; the name of the button that opens it is spelled the American way.' },
]

/** The place-change reasons of `rows` that no cover tells. */
function untold(rows: LedgerRow[]): string[] {
  const notes = new Set(rows.filter((r) => PLACE_KINDS.has(r.kind)).map((r) => r.note))
  return [...notes].filter((n) => !COVERS.some((c) => n.includes(c.note)))
}

describe('the welcome table against the moves ledger', () => {
  it('reads the ledger: it has place changes to hold the table to', () => {
    expect(ledger.filter((r) => PLACE_KINDS.has(r.kind)).length).toBeGreaterThan(500)
  })

  it('every reason a control changed place has a row in the table, or a stated reason it needs none', () => {
    expect(untold(ledger), 'a control moved with no row in shell/whatMovedRows.ts: add the row (and its cover here)').toEqual([])
  })

  it('a move with a new reason and no row is caught', () => {
    const planted = [...ledger, { kind: 'moved', note: 'The squelch knob moved to the far side of the moon.' }]
    expect(untold(planted)).toEqual(['The squelch knob moved to the far side of the moon.'])
    // …and only a change of place is asked for a row.
    expect(untold([...ledger, { kind: 'renamed', note: 'The squelch knob is the hush knob.' }])).toEqual([])
  })

  it('no cover is stale: each still tells a ledger row, and names a row the table has', () => {
    const ids = new Set(MOVED_ROWS.map((r) => r.id))
    for (const c of COVERS) {
      expect(ledger.some((r) => PLACE_KINDS.has(r.kind) && r.note.includes(c.note)), `no ledger row says "${c.note}"`).toBe(true)
      if ('row' in c) expect(ids.has(c.row), `the table has no row "${c.row}"`).toBe(true)
      else expect(c.none.length).toBeGreaterThan(20)
    }
  })

  it('every row has its three sentences in the catalogue and stands in a group the screen lists', () => {
    const groups = new Set(MOVED_GROUPS.map((g) => g.id))
    for (const r of MOVED_ROWS) {
      expect(groups.has(r.group), r.id).toBe(true)
      for (const key of [r.whatKey, r.fromKey, r.toKey]) expect(typeof EN[key], `${r.id}: ${key}`).toBe('string')
      // Every word a sentence asks for is given, and none is given that no sentence asks for.
      const asked = new Set([r.whatKey, r.fromKey, r.toKey].flatMap((key) => [...String(EN[key]).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1])))
      expect([...asked].sort(), r.id).toEqual(Object.keys(r.words?.() ?? {}).sort())
    }
  })
})
