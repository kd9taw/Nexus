// TX4'S RRR OR RR73 FROM THE KEYBOARD (components/tx4Final): WSJT-X 3.0.2's Alt+R and Ctrl+R, its compound-call rule
// and FT4's always-RR73, as the new value of Settings' RRR choice (true = RRR) or null for no change.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { rr73Refused, tx4AfterKey, tx4Rrr } from './tx4Final'

describe('Alt+R and Ctrl+R', () => {
  it('FT8: Alt+R makes RRR RR73, Ctrl+R makes RR73 RRR; each does nothing when Tx4 is already its own', () => {
    expect(tx4AfterKey('rr73', true, 'KD9TAW', 'FT8')).toBe(false)
    expect(tx4AfterKey('rr73', false, 'KD9TAW', 'FT8')).toBeNull()
    expect(tx4AfterKey('rrr', false, 'KD9TAW', 'FT8')).toBe(true)
    expect(tx4AfterKey('rrr', true, 'KD9TAW', 'FT8')).toBeNull()
  })
  it('FT4 is always RR73, so neither key does anything there', () => {
    for (const p of [false, true]) for (const k of ['rr73', 'rrr'] as const) expect(tx4AfterKey(k, p, 'KD9TAW', 'FT4'), `${k} ${p}`).toBeNull()
  })
  it('a compound call off the short list is RRR already, so neither key does anything (FT8)', () => {
    for (const p of [false, true]) for (const k of ['rr73', 'rrr'] as const) expect(tx4AfterKey(k, p, 'KD9TAW/MM', 'FT8'), `${k} ${p}`).toBeNull()
  })
  it('a compound call on the short list keeps RR73', () => {
    for (const c of ['KD9TAW/P', 'W1ABC/7', 'DL/KD9TAW', 'kh6/kd9taw', 'MM/KD9TAW']) expect(tx4AfterKey('rr73', true, c, 'FT8'), c).toBe(false)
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
    ['MM/KD9TAW', false],
    ['KD9TAW/MM', true],
    ['KD9TAW/QRP', true],
    ['XX/KD9TAW', true],
    ['PJ4/KD9TAW', true],
  ] as const)('%s refused: %s', (call, refused) => {
    expect(rr73Refused(call)).toBe(refused)
  })
})

describe('Tx4 as sent (tx4Rrr)', () => {
  it('RRR for a compound call off the short list, RR73 in FT4, otherwise Settings', () => {
    expect(tx4Rrr(false, 'KD9TAW', 'FT8')).toBe(false)
    expect(tx4Rrr(true, 'KD9TAW', 'FT8')).toBe(true)
    expect(tx4Rrr(false, 'KD9TAW/MM', 'FT8')).toBe(true)
    expect(tx4Rrr(false, 'KD9TAW/P', 'FT8')).toBe(false)
    expect(tx4Rrr(true, 'KD9TAW', 'FT4')).toBe(false)
    expect(tx4Rrr(false, 'KD9TAW/MM', 'FT4')).toBe(false)
  })
})

describe("the engine's twin (crates/tempo-core/src/tx4.rs)", () => {
  it('carries the same prefix and suffix tables, in the same order', () => {
    const rust = readFileSync(fileURLToPath(new URL('../../../crates/tempo-core/src/tx4.rs', import.meta.url)), 'utf8')
    const ts = readFileSync(fileURLToPath(new URL('./tx4Final.ts', import.meta.url)), 'utf8')
    // The list after `const NAME`'s opening bracket (Rust `= [`, TypeScript `Set([`), up to its closing one.
    const table = (src: string, name: string, open: string, q: string) => {
      const at = src.indexOf(open, src.indexOf(`const ${name}`)) + open.length
      const body = src.slice(at, src.indexOf(']', at))
      return [...body.matchAll(new RegExp(`${q}([^${q}]*)${q}`, 'g'))].map((m) => m[1])
    }
    for (const name of ['PFX', 'SFX']) {
      const r = table(rust, name, '= [', '"')
      expect(r.length, `${name} in Rust`).toBe(name === 'PFX' ? 339 : 12)
      expect(table(ts, name, 'Set([', "'"), name).toEqual(r)
    }
  })
})
