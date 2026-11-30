// @vitest-environment jsdom
//
// A CONTEST'S EXCHANGE NEVER TAKES PTT OR LOCK. In Phone's board frame the dock's keys cell is a fixed width
// (cockpit-panes.css `--radio-dock-keys`, 16em) holding PTT and Lock. The Field Day exchange ("GIVE 3A WI") stood
// first in it and pushed Lock out of the cell and PTT under its edge; given room of its own, it narrowed the voice
// keyer until CQ and 73 were cut. So the frame's dock draws no exchange (the keyer's contest hint says it), and the
// cockpit that is not framed keeps it. Computed through the real sheets; the boxes in a real window are measured by
// the radioframe probe, checks (f) and (h).
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { panelsWith, phone, phoneFramed, settle } from './stop-line.testkit'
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

describe("Phone's dock keys during a contest", () => {
  it("the frame's keys cell holds PTT and Lock alone, at its plain 16em", async () => {
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    const keys = document.querySelector('.cockpit-txdock.radio-dock .radio-dock-keys')!
    expect(keys, "the dock's keys cell").not.toBeNull()
    expect(keys.querySelector('.ph-ptt'), 'PTT').not.toBeNull()
    expect(keys.querySelector('.ph-lock'), 'Lock').not.toBeNull()
    expect(keys.querySelector('.ph-fd-give'), 'no exchange in the keys cell while the contest runs').toBeNull()
    expect(width(keys)).toBe('16em')
  })

  it('the cockpit that is not framed still shows the exchange by PTT', async () => {
    phone.render(panelsWith<string>([]) as never)
    await settle()
    const give = document.querySelector('.ph-ptt-row .ph-fd-give')
    expect(give, 'the exchange in the PTT row').not.toBeNull()
    expect(give!.textContent).toContain('3A WI')
  })
})
