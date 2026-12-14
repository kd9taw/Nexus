// @vitest-environment jsdom
//
// The prompt to log leaves the screen behind it in plain sight: no dimming and no blur, so the
// operator keeps reading the decodes and the band activity while logging (#661). Every other
// dialog that shares the `.logconfirm-backdrop` keeps its dim and its blur.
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

const QSO = { call: 'DL1ABC', band: '6m', mode: 'FT8' } as unknown as LoggedQso

describe('the backdrop behind a dialog', () => {
  it('the prompt to log neither dims nor blurs the screen behind it', () => {
    const { container } = render(<LogConfirm record={QSO} onConfirm={() => {}} onDiscard={() => {}} />)
    const backdrop = container.querySelector('.logconfirm-backdrop')!
    expect(win(backdrop, 'background', 'background-color'), 'the prompt dims the screen').toMatch(SEE_THROUGH)
    expect(win(backdrop, 'backdrop-filter'), 'the prompt blurs the screen').toMatch(SEE_THROUGH)
  })

  it('another dialog on the same backdrop still dims and blurs', () => {
    render(<ParkStateReview open onClose={() => {}} onApplied={() => {}} />)
    const backdrop = document.querySelector('.logconfirm-backdrop')!
    expect(win(backdrop, 'background', 'background-color')).not.toMatch(SEE_THROUGH)
    expect(win(backdrop, 'backdrop-filter')).toMatch(/blur\(/)
  })
})
