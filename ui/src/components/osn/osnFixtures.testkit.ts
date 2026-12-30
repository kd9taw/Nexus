// Band-figure replies written by hand from the published shapes, for the boxes' tests and the browser probe.
// Every figure is made up. The credit line here is a TEST line on purpose: what the server sends is drawn as
// sent, so a box that printed a line of its own would not match it.
import type { OsnAnswer, OsnBandEntry, OsnBandsReply, OsnDxccReply, OsnFiguresSource, OsnFiguresState, OsnNotice, OsnReachReply } from '../../features/osnFigures'

/** 2026-12-15 20:30:00Z. */
export const AS_OF = Date.UTC(2026, 11, 15, 20, 30) / 1000
export const CREDIT = 'Test credit line,  as sent (example.org) <&> “quoted”.'
/** The stock list for a station in EN: the fields of its ten far regions. */
export const WATCH = ['JO', 'PM', 'QF', 'RH', 'GG', 'KI', 'FK', 'LL', 'ML', 'GC']

const band = (b: string, open: boolean | null, next: number | null, usual = 3, days = 4): OsnBandEntry => ({ band: b, open, next, usual, days })

export const bandsReply = (over: Partial<OsnBandsReply> = {}): OsnBandsReply => ({
  v: 1,
  asOf: AS_OF,
  nextAsOf: AS_OF + 900,
  field: 'EN',
  regions: [
    { field: 'CM', out: [band('40m', false, 0.12, 1), band('20m', true, 1, 4), band('15m', true, 0.83)], in: [band('20m', true, 0.97)], best: '20m', highest: '15m' },
    // Every null and edge the published shape allows.
    { field: 'DM', out: [band('40m', null, null), band('20m', true, null), band('15m', false, 0, 0, 0)], in: [], best: null, highest: null },
    { field: 'JO', out: [band('80m', false, 0.31), band('40m', true, 0.74), band('20m', false, 0.08, 2)], in: [band('40m', true, 0.81), band('20m', null, null)], best: '40m', highest: '40m' },
  ],
  attribution: CREDIT,
  ...over,
})

export const dxccReply = (over: Partial<OsnDxccReply> = {}): OsnDxccReply => ({
  v: 1,
  asOf: AS_OF - 1800,
  nextAsOf: AS_OF + 1800,
  field: 'EN',
  modes: ['FT8', 'FT4'],
  measured: true,
  nextWhy: null,
  entities: [
    { id: 1, name: 'CANADA', bands: [{ band: '40m', heard: true, next: 1, usual: 4, days: 4 }, { band: '20m', heard: true, next: 0.98, usual: 4, days: 4 }] },
    { id: 122, name: 'JERSEY', bands: [{ band: '20m', heard: true, next: 0.77, usual: 3, days: 4 }] },
    { id: 222, name: 'FAROE IS.', bands: [{ band: '20m', heard: false, next: 0.05, usual: 0, days: 0 }] },
    { id: 999, name: null, bands: [{ band: '20m', heard: true, next: null, usual: 1, days: 4 }] },
  ],
  attribution: CREDIT,
  ...over,
})

export const reachReply = (over: Partial<OsnReachReply> = {}): OsnReachReply => ({
  v: 1,
  asOf: AS_OF,
  nextAsOf: AS_OF + 900,
  band: '20m',
  mode: 'FT8',
  fields: [
    { field: 'BK', chance: 0.07, receivers: null },
    { field: 'CM', chance: null, receivers: 47 },
    { field: 'EM', chance: 1, receivers: 233 },
    { field: 'JO', chance: 0.54, receivers: 373 },
    { field: 'PM', chance: 0, receivers: 28 },
  ],
  attribution: CREDIT,
  ...over,
})

export const NOTICES: OsnNotice[] = [
  { id: 1, at: AS_OF - 3600, kind: 'opening', band: '40m', areas: ['JO'], pct: 74 },
  { id: 2, at: AS_OF, kind: 'closing', band: '15m', areas: ['JO', 'KI'], pct: null },
]

export const current = <R>(reply: R): OsnAnswer<R> => ({ gate: 'on', phase: 'current', reply, why: null })
export const stateOf = (over: Partial<OsnFiguresState> = {}): OsnFiguresState => ({ gate: 'on', field: 'EN', notices: true, watch: WATCH, watchIsDefault: true, ...over })

/** A station with the band figures in use, and a record of everything it was asked. */
export function osnStation(over: Partial<OsnFiguresSource> = {}): OsnFiguresSource & { asked: [string, ...unknown[]][] } {
  const asked: [string, ...unknown[]][] = []
  const base: OsnFiguresSource = {
    state: async () => stateOf(),
    bands: async () => current(bandsReply()),
    dxcc: async () => current(dxccReply()),
    reach: async (b) => current(reachReply({ band: b })),
    notices: async () => NOTICES,
    setWatch: async () => {},
    ...over,
  }
  const recorded = Object.fromEntries(Object.entries(base).map(([k, f]) => [k, (...a: unknown[]) => (asked.push([k, ...a]), (f as (...x: unknown[]) => unknown)(...a))]))
  return { ...(recorded as unknown as OsnFiguresSource), asked }
}
