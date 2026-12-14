// @vitest-environment jsdom
//
// The prompt to log dims the screen behind it only lightly and does not blur it, so the operator
// keeps reading the decodes and the band activity while logging (#661), while Stop TX, TX Off and
// Tune behind it still look covered: the backdrop takes their clicks until the prompt is answered,
// and at full brightness they looked live. Every other dialog that shares the
// `.logconfirm-backdrop` keeps its full dim and its blur.
//
// Every assertion resolves the cascade WINNER for the rendered element (cssCascade: importance →
// specificity → source order) — a regex over the sheet would pass on a dead selector.
// ⚠️ jsdom does not paint: what the operator sees is the real-Chrome probe's.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chainOf, parseRules, winnerAt } from '../cssCascade'
import { LogConfirm } from './LogConfirm'
import { ParkStateReview } from './ParkStateReview'
import type { LoggedQso } from '../types'

vi.mock('../api', async (orig) => ({
  ...(await orig<typeof import('../api')>()),
  parkStateReview: vi.fn(() => new Promise(() => {})),
  applyParkStates: vi.fn(),
}))

afterEach(cleanup)

const sheet = readFileSync(resolve(process.cwd(), 'src', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) =>
  m.replace(/[^\n]/g, ' '),
)
const RULES = parseRules(sheet)
const win = (el: Element, ...props: string[]) => winnerAt(RULES, 'dark', chainOf(el), ...props)?.value.trim() ?? null
const SEE_THROUGH = /^(transparent|none)$/
// How much black a `color-mix(in srgb, var(--raw-000000) N%, transparent)` backdrop lays over the
// screen, in percent; null for anything else, so an unrecognised value fails rather than passes.
const dimOf = (value: string | null) => {
  const m = value?.match(/^color-mix\(in srgb, var\(--raw-000000\) (\d+(?:\.\d+)?)%, transparent\)$/)
  return m ? Number(m[1]) : null
}

const QSO = { call: 'DL1ABC', band: '6m', mode: 'FT8' } as unknown as LoggedQso

describe('the backdrop behind a dialog', () => {
  const sharedDim = () => {
    render(<ParkStateReview open onClose={() => {}} onApplied={() => {}} />)
    const backdrop = document.querySelector('.logconfirm-backdrop')!
    const dim = dimOf(win(backdrop, 'background', 'background-color'))
    cleanup()
    return dim
  }

  it('the prompt to log dims the screen behind it lightly and does not blur it', () => {
    const shared = sharedDim()
    const { container } = render(<LogConfirm record={QSO} onConfirm={() => {}} onDiscard={() => {}} />)
    const backdrop = container.querySelector('.logconfirm-backdrop')!
    expect(win(backdrop, 'backdrop-filter'), 'the prompt blurs the screen').toMatch(SEE_THROUGH)
    const dim = dimOf(win(backdrop, 'background', 'background-color'))
    expect(dim, 'the prompt does not dim the screen at all').toBeGreaterThan(0)
    expect(dim!, 'the prompt dims as hard as the other dialogs').toBeLessThan(shared!)
  })

  it('another dialog on the same backdrop still dims fully and blurs', () => {
    render(<ParkStateReview open onClose={() => {}} onApplied={() => {}} />)
    const backdrop = document.querySelector('.logconfirm-backdrop')!
    expect(dimOf(win(backdrop, 'background', 'background-color'))).toBe(55)
    expect(win(backdrop, 'backdrop-filter')).toMatch(/blur\(/)
  })
})
