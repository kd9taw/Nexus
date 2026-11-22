// The QSL glyphs: five letters in a fixed order, each by the state the record carries.
import { describe, expect, it } from 'vitest'
import { qslGlyphs } from './qslGlyphs'
import type { LoggedQso } from '../types'

const base = {
  id: 'a', call: 'K1ABC', grid: null, band: '20m', freqMhz: 14.074, mode: 'FT8', rstSent: null, rstRcvd: null,
  name: null, qth: null, comment: null, notes: null, country: null, whenUnix: 1_790_000_000,
  confirmed: false, awardConfirmed: false,
} as unknown as LoggedQso
const q = (over: Partial<LoggedQso>) => ({ ...base, ...over }) as LoggedQso
const states = (x: LoggedQso) => Object.fromEntries(qslGlyphs(x).map((g) => [g.letter, g.state]))
const at = (outcome: string, detail?: string) => ({ outcome, whenUnix: 1, detail })

describe('the QSL glyphs', () => {
  it('are always L Q E C P, in that order, whatever the record says', () => {
    expect(qslGlyphs(base).map((g) => g.letter)).toEqual(['L', 'Q', 'E', 'C', 'P'])
    expect(Object.values(states(base))).toEqual(['none', 'none', 'none', 'none', 'none'])
  })

  it('reads each service from its own confirmation, else its own upload stamp', () => {
    const x = q({
      qslRcvd: { card: false, lotw: true, eqsl: false, qrz: false },
      upload: { lotw: at('pending'), qrz: at('accepted'), eqsl: at('rejected', 'record'), clublog: at('accepted', 'resend') },
    })
    // A confirmation outranks the upload stamp beside it.
    expect(states(x)).toEqual({ L: 'confirmed', Q: 'done', E: 'failed', C: 'done', P: 'none' })
    expect(states(q({ upload: { clublog: at('rejected', 'resend') } })).C).toBe('resend')
  })

  it('draws the paper card received, sent, queued or not', () => {
    expect(states(q({ qslRcvd: { card: true, lotw: false, eqsl: false } })).P).toBe('confirmed')
    expect(states(q({ qslSent: { sent: true, via: 'B', dateUnix: null } })).P).toBe('done')
    expect(states(q({ extra: [['QSL_SENT', 'Q']] })).P).toBe('waiting')
    const words = qslGlyphs(q({})).find((g) => g.letter === 'P')!.words
    expect(words).toBe('Paper QSL: Not sent')
  })

  it('says a confirmation in the sentence that tells what it is worth, and marks an AG eQSL', () => {
    const x = q({ qslRcvd: { card: false, lotw: false, eqsl: true }, extra: [['APP_EQSL_AG', 'Y']] })
    const e = qslGlyphs(x).find((g) => g.letter === 'E')!
    expect(e.ag).toBe(true)
    expect(e.words).toMatch(/^Authenticity Guaranteed \(AG\) eQSL received/)
  })

  it('reads an old record that names no channel, confirmed but not for awards, as eQSL', () => {
    const e = qslGlyphs(q({ confirmed: true, awardConfirmed: false })).find((g) => g.letter === 'E')!
    expect(e.state).toBe('confirmed')
    expect(e.words).toMatch(/^eQSL only/)
  })
})
