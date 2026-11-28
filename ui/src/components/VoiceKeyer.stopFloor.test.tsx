// @vitest-environment jsdom
//
// THE VOICE KEYER'S ■ STOP MEETS THE TRANSMIT-CONTROL FLOOR. It stops an over (stopVoice → Engine::stop_voice
// flushes the output ring and unkeys), so it is held to the floor a control that ends a transmission is held to,
// `--tx-hit` (36 px, styles.css :root), in Phone's keyer pane. Computed through the real sheets in the order the app
// loads them; the rendered height in a real window is measured by the stopvisible probe's Phone rows. It was about
// 22 px, sized only by its padding and an 11 px label (operator: "Raise it to 36 px everywhere", 2026-11-27).
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { panelsWith, phone, settle } from './stop-line.testkit'
import { PHONE_PANEL_IDS } from '../features/panelState'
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
// The order main.tsx loads them: styles.css, then the pane sheet.
const RULES = parseRules([read('../styles.css'), read('../cockpit-panes.css')].join('\n'))

/** A length in px, or NaN for anything this guard cannot read as one (which fails it: say the floor plainly). */
const px = (v: string | null | undefined) => {
  const m = v?.trim().match(/^(\d+(?:\.\d+)?)px$/)
  return m ? Number(m[1]) : NaN
}
/** The cascade winner of `props` on `el`, its var()s resolved against the tokens the element sees. */
const resolved = (el: Element, ...props: string[]) => {
  const chain = chainOf(el)
  const w = winnerAt(RULES, 'dark', chain, ...props)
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

const FLOOR = () => px(expandWith(tokensAt(RULES, 'dark', chainOf(document.documentElement)), 'var(--tx-hit)'))

describe("the voice keyer's ■ Stop meets the transmit-control floor", () => {
  it('in the keyer pane', async () => {
    phone.render(panelsWith<(typeof PHONE_PANEL_IDS)[number]>([]))
    await settle()
    const stop = document.querySelector('.vk .vk-stop')!
    expect(stop, "the keyer's ■ Stop in its pane").not.toBeNull()
    expect(stop.textContent).toContain('Stop')
    const floor = FLOOR()
    expect(floor, 'the transmit-control floor --tx-hit is 36 px').toBe(36)
    const min = resolved(stop, 'min-height', 'min-block-size')
    expect(px(min), `■ Stop's min-height (${min}) is under the ${floor} px floor`).toBeGreaterThanOrEqual(floor)
    for (const cap of [['height', 'block-size'], ['max-height', 'max-block-size']]) {
      const v = resolved(stop, ...cap)
      if (v == null || v === 'auto' || v === 'none') continue
      expect(px(v), `■ Stop's ${cap[0]} (${v}) holds it under the floor`).toBeGreaterThanOrEqual(floor)
    }
  })

  // Every rule whose subject is the keyer's ■ Stop, whether it matches here or not (a density, a fold, another
  // host): none may size it under the floor.
  it('no rule of any sheet sizes it under the floor', async () => {
    phone.render(panelsWith<(typeof PHONE_PANEL_IDS)[number]>([]))
    await settle()
    const stop = document.querySelector('.vk .vk-stop')!
    const tokens = tokensAt(RULES, 'dark', chainOf(stop))
    const floor = FLOOR()
    const sizing = ['min-height', 'min-block-size', 'height', 'block-size', 'max-height', 'max-block-size']
    const seen: string[] = []
    for (const r of RULES.filter((r) => /\.vk-stop(?![\w-])[^\s>]*$/.test(r.selector))) {
      for (const d of r.decls.filter((d) => sizing.includes(d.prop))) {
        const v = expandWith(tokens, d.value.replace(/!\s*important\s*$/, '').trim())
        seen.push(`${r.selector} { ${d.prop}: ${d.value} }`)
        if (v === 'auto' || v === 'none') continue
        expect(px(v), `${r.selector} { ${d.prop}: ${d.value} } sizes ■ Stop under the ${floor} px floor`).toBeGreaterThanOrEqual(floor)
      }
    }
    expect(seen.length, 'the scan read the rules that size ■ Stop').toBeGreaterThan(0)
  })
})
