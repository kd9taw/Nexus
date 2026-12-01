import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BOARD_TIERS } from './boardGrid'
import { simpleFormFor, simpleRowsFor } from './simpleForm'

// WHO CHOOSES THE SIMPLE FORM OF A STRIP OR A DOCK: the layout and the frame's width class, in code, and nothing else.

describe('simpleFormFor: the layout and the width class, nothing else', () => {
  it('Full never draws a Simple form, at any width', () => {
    for (const tier of [...BOARD_TIERS, null]) expect(simpleFormFor('full', tier), String(tier)).toBe(false)
  })

  it('Simple draws its forms from md up, and Full’s forms below md and before any width is known', () => {
    expect(BOARD_TIERS.filter((t) => simpleFormFor('simple', t))).toEqual(['md', 'lg', 'xl', 'xxl', 'xxxl'])
    expect(simpleFormFor('simple', null)).toBe(false)
  })

  it('the six Tx rows are drawn in place from xl up in Simple, and behind Tx ▴ at md and lg', () => {
    expect(BOARD_TIERS.filter((t) => simpleRowsFor('simple', t))).toEqual(['xl', 'xxl', 'xxxl'])
    for (const tier of BOARD_TIERS) expect(simpleRowsFor('full', tier), tier).toBe(false)
  })
})

describe('no board, option or stored record reaches the rule', () => {
  // The rule's module is the one place a strip or a dock asks. It may read the layout and the frame's width class and
  // fold; a board, its settings, a placement's options or a store are not among the things it can see at all.
  const SRC = readFileSync(fileURLToPath(new URL('./simpleForm.ts', import.meta.url)), 'utf8')
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const imports = [...code.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort()

  it('it imports the layout, the width classes and the frame’s info only', () => {
    expect(imports).toEqual(['../layout', '../layout', './BoardFrame', './boardGrid'])
  })

  it('it names no board, settings, option or storage', () => {
    for (const word of ['settings', 'board.', 'localStorage', 'formOf', 'widgets']) expect(code.includes(word), word).toBe(false)
  })

  it('the frame info it reads is the width class and the fold: never the board’s widgets or what it stores', () => {
    expect([...code.matchAll(/const \{ ([^}]+) \} = useFrameInfo\(\)/g)].map((m) => m[1])).toEqual(['tier, fold', 'tier, fold'])
  })
})
