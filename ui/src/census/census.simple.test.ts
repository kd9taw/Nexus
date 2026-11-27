// THE SIMPLE LAYOUT'S CENSUS LEDGER (census.simple.ts): the checked-in file is well formed, nothing in it is
// approved that the maintainer has not approved, and the rule itself answers as its header says.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLACEABLE } from '../features/widgets/placeable.manifest'
import type { Entry } from './census.plan'
import { SECTIONS } from './census.plan'
import { enforcedSections, missingInSimple, validateSimpleLedger, type SimpleRow } from './census.simple'

const opts = { placeable: PLACEABLE, sections: SECTIONS, today: '2026-11-26' }
const file = () => JSON.parse(readFileSync(resolve(process.cwd(), 'census/simple-ledger.json'), 'utf8')) as { screens: Record<string, unknown>[]; rows: unknown[] }
const key = (state: string, name: string) => ({ section: 'operate', state, role: 'button', name, shortcut: '' })
const entry = (state: string, name: string, count = 1): Entry => ({ ...key(state, name), count })

describe('ui/census/simple-ledger.json', () => {
  it('is well formed: every press is a named one, every tick names placeable panels', () => {
    const ledger = validateSimpleLedger(file(), opts)
    expect(ledger.screens.map((s) => s.section)).toEqual(['operate', 'cw', 'phone', 'pota', 'logbook'])
    for (const s of ledger.screens) expect(s.placements.length, s.section).toBeGreaterThan(0)
  })

  it('every screen is PROPOSED: a table is enforced only once the maintainer approves that screen', () => {
    const ledger = validateSimpleLedger(file(), opts)
    expect(ledger.screens.filter((s) => s.status !== 'proposed').map((s) => s.section)).toEqual([])
    expect(enforcedSections(ledger)).toEqual([])
  })
})

describe('what the file may not say', () => {
  const base = () => ({ version: 1, screens: [{ section: 'operate', status: 'proposed', placements: [] as unknown[] }], rows: [] as unknown[] })
  const bad = (edit: (d: ReturnType<typeof base>) => void) => {
    const d = base()
    edit(d)
    return () => validateSimpleLedger(d, opts)
  }

  it('reads the base (control)', () => {
    expect(validateSimpleLedger(base(), opts).screens).toHaveLength(1)
  })

  it('an approved screen without the maintainer’s recorded yes, or with one dated in the future', () => {
    expect(bad((d) => void (d.screens[0].status = 'approved'))).toThrow(/recorded yes/)
    expect(bad((d) => Object.assign(d.screens[0], { status: 'approved', approved: { by: 'maintainer', on: '2026-11-27', where: 'in session' } }))).toThrow(/later than today/)
    expect(bad((d) => Object.assign(d.screens[0], { status: 'approved', approved: { by: 'someone', on: '2026-11-26', where: 'in session' } }))).toThrow(/maintainer/)
    const ok = base()
    Object.assign(ok.screens[0], { status: 'approved', approved: { by: 'maintainer', on: '2026-11-26', where: 'the Simple review, in session' } })
    expect(enforcedSections(validateSimpleLedger(ok, opts))).toEqual(['operate'])
  })

  it('a "Full only" control: there is no such reach, and "drawn" needs no row', () => {
    expect(bad((d) => d.rows.push({ from: key('capable', 'Split'), reach: 'full-only', note: 'n' }))).toThrow(/nothing is Full-only/)
    expect(bad((d) => d.rows.push({ from: key('capable', 'Split'), reach: 'drawn', note: 'n' }))).toThrow(/reach/)
  })

  it('a press that is not one of Simple’s named presses, or that is more than one step away', () => {
    expect(bad((d) => d.rows.push({ from: key('capable', 'Split'), reach: 'press', via: 'somewhere', to: key('capable › radio', 'Split'), note: 'n' }))).toThrow(/named|presses/)
    expect(bad((d) => d.rows.push({ from: key('capable', 'Split'), reach: 'press', via: 'radio', to: key('capable › radio › more', 'Split'), note: 'n' }))).toThrow(/one named press away/)
    expect(bad((d) => d.rows.push({ from: key('capable', 'Split'), reach: 'press', via: 'radio', to: key('capable › radio', 'SPLIT'), note: 'n' }))).toThrow(/SAME control/)
  })

  it('a tick for something that is not a placeable panel: a transmit control has no panel id', () => {
    for (const panel of ['txmsgs', 'voiceKeyer', 'stopTx', 'ptt'])
      expect(bad((d) => d.rows.push({ from: key('capable', 'Tx 1'), reach: 'tick', panel, note: 'n' })), panel).toThrow(/not a placeable panel/)
    expect(bad((d) => d.screens[0].placements.push({ what: 'the Tx rows', reach: 'tick', panels: ['txmsgs'] }))).toThrow(/not a placeable panel/)
  })

  it('a tick for a panel that cannot stand on that screen’s board: CW cannot tick on a Phone-only panel', () => {
    const cw = () => ({ version: 1, screens: [{ section: 'cw', status: 'proposed', placements: [] as unknown[] }], rows: [] as unknown[] })
    const withPanel = (panel: string) => {
      const d = cw()
      d.screens[0].placements.push({ what: 'a pane', reach: 'tick', panels: [panel] })
      return () => validateSimpleLedger(d, opts)
    }
    expect(withPanel('copilot')).not.toThrow()
    expect(withPanel('spacewx'), 'a shared panel stands on any board').not.toThrow()
    for (const phoneOnly of ['rigscope', 'freedv']) expect(withPanel(phoneOnly), phoneOnly).toThrow(/cannot stand on the cw board/)
    // FT's own panes are FT's: not CW's to tick, and the same for a row.
    expect(withPanel('callRoster')).toThrow(/cannot stand on the cw board/)
    const d = cw()
    d.rows.push({ from: { section: 'cw', state: 'capable', role: 'button', name: 'Roster sort', shortcut: '' }, reach: 'tick', panel: 'callRoster', note: 'n' })
    expect(() => validateSimpleLedger(d, opts)).toThrow(/cannot stand on the cw board/)
  })

  it('two rows for one entry, and a row for a section with no screen', () => {
    const row = { from: key('capable', 'Roster'), reach: 'tick', panel: 'callRoster', note: 'n' }
    expect(bad((d) => d.rows.push(row, row))).toThrow(/second row/)
    expect(bad((d) => d.rows.push({ ...row, from: { ...row.from, section: 'cw' } }))).toThrow(/no screen/)
  })
})

describe('the rule: drawn, one named press away, or one Panels tick away', () => {
  const full = [entry('capable', 'Call CQ'), entry('capable', 'Split'), entry('capable', 'Roster sort'), entry('capable', 'Tx 1', 6)]
  const rows: SimpleRow[] = [
    { from: key('capable', 'Split'), reach: 'press', via: 'radio', to: key('capable › radio', 'Split'), note: 'n' },
    { from: key('capable', 'Roster sort'), reach: 'tick', panel: 'callRoster', note: 'n' },
    { from: key('capable', 'Tx 1'), reach: 'press', via: 'tx', to: key('capable › tx', 'Tx 1'), note: 'n' },
  ]
  const simple = [entry('capable', 'Call CQ'), entry('capable › radio', 'Split'), entry('capable › tx', 'Tx 1', 6)]

  it('holds where every Full entry is drawn, behind its press, or on a panel a tick adds', () => {
    expect(missingInSimple(full, simple, rows)).toEqual([])
  })

  it('a control with no row that Simple does not draw is missing', () => {
    expect(missingInSimple(full, simple, rows.slice(1)).map((e) => e.name)).toEqual(['Split'])
  })

  it('a press whose sheet does not hold the control, or holds fewer of them, is missing', () => {
    expect(missingInSimple(full, simple.slice(0, 1), rows).map((e) => e.name)).toEqual(['Split', 'Tx 1'])
    expect(missingInSimple(full, [...simple.slice(0, 2), entry('capable › tx', 'Tx 1', 5)], rows).map((e) => e.name)).toEqual(['Tx 1'])
  })

  it('a control Simple draws fewer of than Full, with no row, is missing', () => {
    expect(missingInSimple([entry('capable', 'Macro', 8)], [entry('capable', 'Macro', 6)], []).map((e) => e.name)).toEqual(['Macro'])
  })
})
