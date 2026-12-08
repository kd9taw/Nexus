// Settings ▸ Services ▸ Connections in the status column: a row that has no room for its state word on one line
// carries it to a line of its own, whole, and never runs it past the column's edge ("workin", "no creden" at 1920×1080,
// where the column is about 290 px). Read off the cascade (cssCascade computes the winners); that the words come out
// whole in a real window is the measuring run beside this change's notes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseRules, winnerAt, type El } from '../cssCascade'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RULES = parseRules(blank(readFileSync(new URL('../styles.css', import.meta.url), 'utf8')))
const el = (tag: string, classes: string[], attrs: Record<string, string> = {}): El => ({ tag, classes, attrs })

describe('a Connections row', () => {
  const row = [el('fieldset', ['settings-section'], { id: 'settings-connections' }), el('div', ['conn-status-grid']), el('div', ['conn-status-row'])]
  it('wraps rather than overflowing the column', () => {
    expect(winnerAt(RULES, 'dark', row, 'flex-wrap', 'flex-flow')?.value).toBe('wrap')
  })
  it('its state word is never squeezed below its own width', () => {
    const state = [...row, el('span', ['conn-state', 'on'])]
    const w = winnerAt(RULES, 'dark', state, 'flex-shrink', 'flex')?.value ?? '1'
    expect(w === 'none' || w === '0' || /^0 0 /.test(w) || /^\S+ 0(\s|$)/.test(w)).toBe(true)
  })
})
