// THE WATCH LIST IS A SETTING: a box's star saves `settings.osn.watchFields` over the settings as the station holds
// them now, and changes nothing else of the network's table; the station's notice rule reads that list.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const held = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, sent: [] as Record<string, unknown>[] }))
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSettings: vi.fn(async () => structuredClone(held.settings)),
  setSettings: vi.fn(async (s: Record<string, unknown>) => {
    held.sent.push(s)
    held.settings = s
    return {}
  }),
}))

import { OSN_STATION } from './osnStation'

beforeEach(() => {
  held.sent = []
  held.settings = { mycall: 'Q0TEST', osn: { takePart: true, showScores: false, consented: true, figures: true, notices: false, watchFields: null } }
})

describe('the watch list a box saves', () => {
  it('is written to settings.osn.watchFields, the rest of the table and the settings as they are now', async () => {
    await OSN_STATION.setWatch(['JO', 'CM'])
    expect(held.sent).toHaveLength(1)
    expect(held.sent[0]).toEqual({ mycall: 'Q0TEST', osn: { takePart: true, showScores: false, consented: true, figures: true, notices: false, watchFields: ['JO', 'CM'] } })
    // A change made elsewhere since (the station's own) is kept: the save reads before it writes.
    held.settings = { ...held.settings, osn: { ...(held.settings.osn as object), notices: true } }
    await OSN_STATION.setWatch(null)
    expect(held.sent[1].osn).toEqual({ takePart: true, showScores: false, consented: true, figures: true, notices: true, watchFields: null })
  })
})
