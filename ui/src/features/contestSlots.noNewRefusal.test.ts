import { describe, expect, it } from 'vitest'
import slots from './__fixtures__/contest-exchange-slots.json'
import main from './__fixtures__/contest-acceptance-main.json'
import { fdFieldOk } from './contestSlots'
import { countyLineDomain } from './countyLine'
import type { ContestFieldSpec } from '../types'

// ---------------------------------------------------------------------------
// ⭐ READING THE CONTEST LISTS FROM THE RULES FILE REFUSES NOTHING THE BUILD BEFORE IT TOOK.
//
// Every exchange box of every contest, from every kind of call (in the USA, Alaska, Hawaii,
// Canada, DX, or not yet known), over every state, DC, province, territory and Mexican state code
// and name the earlier build held, common DX prefixes and country names, and a few typos. What
// that build did with each is `contest-acceptance-main.json`: its own `fdFieldOk`, with the value
// lists it held then, run over these same slots before those lists were deleted, never a
// hand-written expectation. Anything it took, this build must take: a DC station in the Ohio QSO
// Party, or a Yukon one, must never find Log greyed where it was not before.
//
// The slots are the station's own (`contest-exchange-slots.json`, written by a Rust test from the
// DTO it sends), and they are passed exactly as the entry strip passes them, county line included.
// ---------------------------------------------------------------------------

type Slots = Record<string, Record<string, ContestFieldSpec>>
const station = slots as unknown as Slots
const baseline = main as { inputs: string[]; entities: string[]; refused: Record<string, Record<string, Record<string, string[]>>> }

describe('no exchange box refuses what the build before the rules-file lists took', () => {
  it('walks every contest and every slot the earlier build had', () => {
    expect(Object.keys(baseline.refused).length).toBeGreaterThanOrEqual(23)
    for (const [contest, bySlot] of Object.entries(baseline.refused)) {
      expect(Object.keys(station[contest] ?? {}).sort(), contest).toEqual(Object.keys(bySlot).sort())
    }
  })

  it('takes every value it took, from every kind of call', () => {
    const added: string[] = []
    for (const [contest, bySlot] of Object.entries(baseline.refused)) {
      for (const [key, byEntity] of Object.entries(bySlot)) {
        const spec = station[contest][key]
        for (const [entityKey, refused] of Object.entries(byEntity)) {
          const entity = entityKey === 'none' ? null : entityKey
          for (const v of baseline.inputs) {
            if (refused.includes(v)) continue
            if (!fdFieldOk(spec, v, countyLineDomain(spec.domains), entity)) added.push(`${contest} ${key} ${entityKey}: ${v}`)
          }
        }
      }
    }
    expect(added).toEqual([])
  })

  it('has teeth: the baseline does refuse where the earlier build checked a list', () => {
    // Field Day's section box refused a DX prefix then and refuses it now, so a walk that
    // compared nothing would not pass this.
    expect(baseline.refused.arrlfd.SECTION['United States']).toContain('DL')
    expect(fdFieldOk(station.arrlfd.SECTION, 'DL', undefined, 'United States')).toBe(false)
  })
})
