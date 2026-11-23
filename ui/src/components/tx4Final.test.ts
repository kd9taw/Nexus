// TX4'S RRR OR RR73 FROM THE KEYBOARD (components/tx4Final): WSJT-X 3.0.2's Alt+R and Ctrl+R, its compound-call rule
// and FT4's always-RR73, as the new value of Settings' RRR choice (true = RRR) or null for no change.
import { describe, expect, it } from 'vitest'
import { rr73Refused, tx4AfterKey } from './tx4Final'

describe('Alt+R and Ctrl+R', () => {
  it('FT8: Alt+R makes RRR RR73, Ctrl+R makes RR73 RRR; each does nothing when Tx4 is already its own', () => {
    expect(tx4AfterKey('rr73', true, 'KD9TAW', 'FT8')).toBe(false)
    expect(tx4AfterKey('rr73', false, 'KD9TAW', 'FT8')).toBeNull()
    expect(tx4AfterKey('rrr', false, 'KD9TAW', 'FT8')).toBe(true)
    expect(tx4AfterKey('rrr', true, 'KD9TAW', 'FT8')).toBeNull()
  })
  it('FT4 is always RR73: Ctrl+R does nothing, Alt+R makes RRR RR73', () => {
    expect(tx4AfterKey('rrr', false, 'KD9TAW', 'FT4')).toBeNull()
    expect(tx4AfterKey('rrr', true, 'KD9TAW', 'FT4')).toBeNull()
    expect(tx4AfterKey('rr73', true, 'KD9TAW', 'FT4')).toBe(false)
    expect(tx4AfterKey('rr73', false, 'KD9TAW', 'FT4')).toBeNull()
  })
  it('a compound call off the short list cannot have RR73 (except in FT4); Ctrl+R still makes RRR', () => {
    expect(tx4AfterKey('rr73', true, 'KD9TAW/MM', 'FT8')).toBeNull()
    expect(tx4AfterKey('rr73', true, 'KD9TAW/MM', 'FT4')).toBe(false)
    expect(tx4AfterKey('rrr', false, 'KD9TAW/MM', 'FT8')).toBe(true)
  })
  it('a compound call on the short list keeps RR73', () => {
    for (const c of ['KD9TAW/P', 'W1ABC/7', 'DL/KD9TAW', 'kh6/kd9taw']) expect(tx4AfterKey('rr73', true, c, 'FT8'), c).toBe(false)
  })
})

describe('the compound-call rule (WSJT-X shortList)', () => {
  it.each([
    ['KD9TAW', false],
    ['KD9TAW/P', false],
    ['KD9TAW/A', false],
    ['KD9TAW/9', false],
    ['DL/KD9TAW', false],
    ['VP2V/KD9TAW', false],
    ['KD9TAW/MM', true],
    ['KD9TAW/QRP', true],
    ['XX/KD9TAW', true],
    ['PJ4/KD9TAW', true],
  ] as const)('%s refused: %s', (call, refused) => {
    expect(rr73Refused(call)).toBe(refused)
  })
})
