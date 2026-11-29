// @vitest-environment jsdom
//
// THE VOICE KEYER'S ■ STOP MEETS THE TRANSMIT-CONTROL FLOOR. It stops an over (stopVoice → Engine::stop_voice
// flushes the output ring and unkeys), so it is held to the floor a control that ends a transmission is held to,
// `--tx-hit` (36 px, styles.css :root), wherever the keyer stands: Phone's dock in its board frame, in each of the
// dock's three forms (the row, stacked on a narrow frame, folded into the flow), and the keyer pane of the cockpit
// that is not framed. Computed through the real sheets in the order the app loads them; the rendered height in a real
// window is measured by the radioframe and stopvisible probes. It was 22 px in the dock's row (operator: "Raise it to
// 36 px everywhere", 2026-11-27).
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
// The screen's own sheet loads before styles.css (a component's import), then the pane sheet.
const RULES = parseRules([read('./radioScreen.css'), read('../styles.css'), read('../cockpit-panes.css')].join('\n'))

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

function expectAtFloor(stop: Element, where: string) {
  const floor = FLOOR()
  expect(floor, 'the transmit-control floor --tx-hit is 36 px').toBe(36)
  const min = px(resolved(stop, 'min-height', 'min-block-size'))
  expect(min, `${where}: ■ Stop's min-height (${resolved(stop, 'min-height', 'min-block-size')}) is under the ${floor} px floor`).toBeGreaterThanOrEqual(floor)
  for (const cap of [['height', 'block-size'], ['max-height', 'max-block-size']]) {
    const v = resolved(stop, ...cap)
    if (v == null || v === 'auto' || v === 'none') continue
    expect(px(v), `${where}: ■ Stop's ${cap[0]} (${v}) holds it under the floor`).toBeGreaterThanOrEqual(floor)
  }
}

describe("the voice keyer's ■ Stop meets the transmit-control floor", () => {
  for (const [form, apply] of [
    ['the dock row', () => {}],
    ['the dock stacked on a narrow frame', (d: Element) => d.classList.add('radio-dock-stack')],
    ['the dock folded into the flow', (d: Element) => d.setAttribute('data-fold', 'on')],
  ] as Array<[string, (d: Element) => void]>) {
    it(`in Phone's board frame: ${form}`, async () => {
      phoneFramed.render(panelsWith<string>([]) as never)
      await settle()
      const dock = document.querySelector('.cockpit-txdock.radio-dock')!
      expect(dock, "Phone's dock").not.toBeNull()
      apply(dock)
      const stop = dock.querySelector('.ph-keyer-dock .vk-stop')!
      expect(stop, "the keyer's ■ Stop in the dock").not.toBeNull()
      expect(stop.textContent).toContain('Stop')
      expectAtFloor(stop, form)
    })
  }

  // The dock's own rules are written `.radio-dock:not([data-fold='on'], .radio-dock-stack) …`, a selector list inside
  // :not() that the resolver cannot match (it splits the list at its comma), so the cascade above never sees them. Every
  // rule whose subject is the keyer's ■ Stop, matched or not, is therefore read here as well: none may size it under
  // the floor.
  it('no rule of any sheet sizes it under the floor', async () => {
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    const stop = document.querySelector('.ph-keyer-dock .vk-stop')!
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

  it('in the keyer pane of the cockpit that is not framed', async () => {
    phone.render(panelsWith<string>([]) as never)
    await settle()
    const stop = document.querySelector('.vk .vk-stop')!
    expect(stop, "the keyer's ■ Stop in its pane").not.toBeNull()
    expectAtFloor(stop, 'the keyer pane')
  })
})
