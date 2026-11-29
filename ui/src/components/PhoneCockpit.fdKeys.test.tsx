// @vitest-environment jsdom
//
// A CONTEST'S EXCHANGE NEVER TAKES PTT OR LOCK. In Phone's board frame the dock's keys cell is a fixed width
// (cockpit-panes.css `--radio-dock-keys`, 16em) holding PTT and Lock. The Field Day exchange ("GIVE 3A WI") stood
// first in it and pushed Lock out of the cell and PTT under its edge. Now, while a contest's exchange shows, the
// cell is wider by the exchange (`.radio-dock-keys-fd`, `--radio-dock-keys-fd`) and the exchange stands after Lock.
// Computed through the real sheets; the boxes in a real window are measured by the radioframe probe, check (h).
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { panelsWith, phoneFramed, settle } from './stop-line.testkit'
import { chainOf, expandWith, parseRules, tokensAt, winnerAt } from '../cssCascade'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (rel: string) => blank(readFileSync(new URL(rel, import.meta.url), 'utf8'))
const RULES = parseRules([read('./radioScreen.css'), read('../styles.css'), read('../cockpit-panes.css')].join('\n'))
const width = (el: Element) => {
  const chain = chainOf(el)
  const w = winnerAt(RULES, 'dark', chain, 'width', 'inline-size')
  return w ? expandWith(tokensAt(RULES, 'dark', chain), w.value) : null
}

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

describe("Phone's dock keys with a contest's exchange", () => {
  it('the keys cell is wider by the exchange, which stands after PTT and Lock', async () => {
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    const keys = document.querySelector('.cockpit-txdock.radio-dock .radio-dock-keys')!
    expect(keys, "the dock's keys cell").not.toBeNull()
    const give = keys.querySelector('.ph-fd-give')
    expect(give, 'the running contest shows its exchange in the keys row').not.toBeNull()
    expect(give!.textContent).toContain('3A WI')
    expect(keys.classList.contains('radio-dock-keys-fd'), 'the keys cell says it holds an exchange').toBe(true)
    // 16em for PTT and Lock, then the exchange's 6em and one gap.
    expect(width(keys)).toBe('calc(22em + 8px)')
    // The keys' own order: PTT and Lock are the cell's first boxes once the exchange is ordered after them.
    const order = (sel: string) => RULES.filter((r) => r.selector.endsWith(sel)).flatMap((r) => r.decls.filter((d) => d.prop === 'order').map((d) => d.value))
    expect(order('.radio-dock-keys .ph-fd-give'), 'the exchange is ordered after Lock in the row').toContain('1')
  })

  it('without an exchange the keys cell is its plain 16em', async () => {
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    const keys = document.querySelector('.cockpit-txdock.radio-dock .radio-dock-keys')!
    keys.querySelector('.ph-fd-give')?.remove()
    keys.classList.remove('radio-dock-keys-fd')
    expect(width(keys)).toBe('16em')
  })
})
