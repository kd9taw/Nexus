// Settings ▸ Services ▸ Connections ▸ Connection log: a line's time and service name keep their width, so a long name
// ("QRZ callbook (name/QTH)") leaves the message little room. The line then carries its message to a line of its own,
// whole, and a single token wider than the list (an address in an error) breaks rather than running past the list's
// edge ("Loo") and scrolling it sideways. Read off the cascade (cssCascade computes the winners); that the lines come out whole
// in a real window is the measuring run beside this change's notes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseRules, winnerAt, type El } from '../cssCascade'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RULES = parseRules(blank(readFileSync(new URL('../styles.css', import.meta.url), 'utf8')))
const el = (tag: string, classes: string[], attrs: Record<string, string> = {}): El => ({ tag, classes, attrs })

describe('a Connection log line', () => {
  const line = [
    el('fieldset', ['settings-section'], { id: 'settings-connections' }),
    el('ul', ['conn-log-list']),
    el('li', ['conn-ev', 'ok']),
  ]
  const msg = [...line, el('span', ['conn-ev-msg'])]
  it('wraps its message to a line of its own rather than overflowing the list', () => {
    expect(winnerAt(RULES, 'dark', line, 'flex-wrap', 'flex-flow')?.value).toBe('wrap')
  })
  it('breaks a word that cannot fit instead of running past the edge', () => {
    expect(winnerAt(RULES, 'dark', msg, 'overflow-wrap', 'word-wrap')?.value).toBe('anywhere')
  })
})
