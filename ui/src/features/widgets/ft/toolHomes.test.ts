// THE RADIO LINE'S TOOL HOMES (features/widgets/ft/toolHomes), as the design's table: every width class,
// with and without a waterfall on the board, with and without the shell's slot. One home per group, always.
import { describe, expect, it } from 'vitest'
import { BOARD_TIERS } from '../../boards/boardGrid'
import { toolHomes, waterfallHasBar } from './toolHomes'

const WF = new Set(['radioLine', 'waterfall', 'callRoster'])
const NO_WF = new Set(['radioLine', 'callRoster'])

describe('toolHomes', () => {
  it('the table, row by row', () => {
    const rows = BOARD_TIERS.flatMap((tier) =>
      [true, false].flatMap((wf) => [true, false].map((slot) => ({ tier, wf, slot, ...toolHomes(tier, wf ? WF : NO_WF, slot) }))),
    )
    for (const r of rows) {
      const wide = ['lg', 'xl', 'xxl', 'xxxl'].includes(r.tier)
      const at = JSON.stringify(r)
      expect(r.decode, at).toBe(wide ? 'line' : r.wf ? 'waterfall' : 'more')
      const widest = ['xl', 'xxl', 'xxxl'].includes(r.tier)
      expect(r.station, at).toBe(widest ? 'line' : (r.tier === 'md' || r.tier === 'lg') && r.slot ? 'shell' : 'more')
      expect(r.clarifiers, at).toBe(r.tier === 'md' || r.tier === 'lg' ? 'more' : 'line')
    }
    // Spot checks of the design's own rows.
    expect(toolHomes('md', WF, true)).toEqual({ decode: 'waterfall', station: 'shell', clarifiers: 'more' })
    expect(toolHomes('md', WF, false)).toEqual({ decode: 'waterfall', station: 'more', clarifiers: 'more' })
    expect(toolHomes('sm', NO_WF, true)).toEqual({ decode: 'more', station: 'more', clarifiers: 'line' })
    expect(toolHomes('lg', NO_WF, false)).toEqual({ decode: 'line', station: 'more', clarifiers: 'more' })
    expect(toolHomes('lg', WF, true)).toEqual({ decode: 'line', station: 'shell', clarifiers: 'more' })
    expect(toolHomes('xl', NO_WF, false)).toEqual({ decode: 'line', station: 'line', clarifiers: 'line' })
  })

  it('a compact line keeps neither group on its row, at any width: decode to the waterfall’s ⚙ (else the drawer), station to the drawer, the clarifiers with the step', () => {
    for (const tier of [...BOARD_TIERS, null]) for (const slot of [true, false]) {
      expect(toolHomes(tier, WF, slot, true), `${tier} ${slot}`).toEqual({ decode: 'waterfall', station: 'drawer', clarifiers: 'line' })
      expect(toolHomes(tier, NO_WF, slot, true), `${tier} ${slot}`).toEqual({ decode: 'drawer', station: 'drawer', clarifiers: 'line' })
    }
  })

  it('one home per tool still holds: not compact, the answer is what it always was (the drawer is never a home)', () => {
    for (const tier of BOARD_TIERS) for (const wf of [WF, NO_WF]) for (const slot of [true, false]) {
      const full = toolHomes(tier, wf, slot)
      expect(toolHomes(tier, wf, slot, false)).toEqual(full)
      expect(Object.values(full)).not.toContain('drawer')
    }
  })

  it('on MSK144 the waterfall has no title bar: the decode tools go where they go with no waterfall, and nothing else moves', () => {
    expect(waterfallHasBar('MSK144')).toBe(false)
    for (const mode of ['FT8', 'FT4', 'WSPR', 'Q65', undefined]) expect(waterfallHasBar(mode), String(mode)).toBe(true)
    for (const tier of [...BOARD_TIERS, null]) for (const slot of [true, false]) for (const compact of [true, false]) {
      const at = `${tier} ${slot} ${compact}`
      expect(toolHomes(tier, WF, slot, compact, false), at).toEqual(toolHomes(tier, NO_WF, slot, compact))
      expect(toolHomes(tier, WF, slot, compact, false).decode, at).not.toBe('waterfall')
      // With a bar it is what it always was.
      expect(toolHomes(tier, WF, slot, compact, true), at).toEqual(toolHomes(tier, WF, slot, compact))
    }
  })

  it('popped out, the waterfall has no title bar either (its slot is the re-dock bar): the decode tools never home there', () => {
    expect(waterfallHasBar('FT8', 'popped')).toBe(false)
    expect(waterfallHasBar('FT8', 'docked')).toBe(true)
    for (const tier of [...BOARD_TIERS, null]) for (const compact of [true, false])
      expect(toolHomes(tier, WF, true, compact, waterfallHasBar('FT8', 'popped')).decode, `${tier} ${compact}`).not.toBe('waterfall')
  })

  it('an unknown width class places nothing on the line', () => {
    expect(toolHomes(null, WF, true)).toEqual({ decode: 'waterfall', station: 'more', clarifiers: 'line' })
  })
})
