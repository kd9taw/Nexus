// @vitest-environment jsdom
//
// THE DIAL ON THE PHONE AND CW FRAMES READS ON THE PANEL IT STANDS ON. A display well is the dark palette, face and
// inks together (styles.css DISPLAY WELLS). The frames' VFO panel takes the dial's face off (radioScreen.css), and
// while the dial kept the well's class it kept the inks made for that face: in the light theme pale blue digits on a
// white panel, 1.6:1. With no face it is no well, so its digits are the theme's own readout ink, the navy of Light.
//
// Resolved over every sheet, on the chain the real screens render, in every mode: the digits' colour against the
// first background painted behind them. The dark modes must resolve exactly what a well resolves there: no change.
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { cwFramed, panelsWith, phoneFramed, settle, type Case } from './stop-line.testkit'
import { MODES, SKIN_MODES, baseTheme, chainOf, contrast, expandWith, parseRules, rgbHex, rootTokensFrom, toRgb, tokenCut, tokensAt, winnerAt, withProps, type El, type Mode, type Rgb } from '../cssCascade'

vi.setConfig({ testTimeout: 60_000 })

vi.mock('../api', async (importOriginal) => (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

const SRC = resolve(process.cwd(), 'src')
const order = { n: 0 }
const RULES = ['styles.css', 'cockpit-panes.css', ...(readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith('.css') && f !== 'styles.css' && f !== 'cockpit-panes.css').sort()]
  .flatMap((f) => parseRules(readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), order))
const ALL = [...new Set([...MODES, ...SKIN_MODES])]

const tokensOf = (chain: El[], mode: Mode) => tokensAt(tokenCut(RULES, mode, chain), mode, chain)
const win = (chain: El[], mode: Mode, ...props: string[]) => winnerAt(withProps(RULES, props), mode, chain, ...props)

/** The first background painted behind `chain`'s element, itself included, up to the page. */
function groundOf(chain: El[], mode: Mode): Rgb {
  for (let n = chain.length; n > 0; n--) {
    const at = chain.slice(0, n)
    const w = win(at, mode, 'background', 'background-color')
    const c = w ? toRgb(expandWith(tokensOf(at, mode), w.value), [255, 0, 255]) : null
    if (w && c && !/^(transparent|none|0)$/.test(w.value.trim())) return c
  }
  return toRgb(rootTokensFrom(RULES, mode).get('--bg')!, [255, 255, 255])!
}
const inkOf = (chain: El[], mode: Mode) => {
  const w = win(chain, mode, 'color')
  expect(w, 'the digits declare no colour').not.toBeNull()
  return toRgb(expandWith(tokensOf(chain, mode), w!.value), [255, 255, 255])!
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
for (const [view, c] of [['Phone', phoneFramed], ['CW', cwFramed]] as Array<[string, Case<any>]>) {
  describe(`${view}: the main dial's digits`, () => {
    const digits = async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const el = document.querySelector('.board-head [data-widget="vfoA"] .ch-readout .readout-val')
      expect(el, 'the dial did not render').not.toBeNull()
      return chainOf(el!)
    }

    it('in every light theme they are the theme’s own readout ink, at least 4.5:1 on what is painted behind them', async () => {
      const chain = await digits()
      const bad = ALL.filter((m) => baseTheme(m) === 'light').flatMap((m) => {
        const ink = inkOf(chain, m)
        const ground = groundOf(chain, m)
        const own = toRgb(expandWith(rootTokensFrom(RULES, m), 'var(--readout)'), [255, 255, 255])!
        const ratio = contrast(ink, ground)
        return ratio < 4.5 || rgbHex(ink) !== rgbHex(own) ? [`${m}: ${rgbHex(ink)} on ${rgbHex(ground)} = ${ratio.toFixed(2)}:1, the theme's readout is ${rgbHex(own)}`] : []
      })
      expect(bad).toEqual([])
      expect(rgbHex(inkOf(chain, 'light')), 'Light’s navy').toBe('#143d6b')
    })

    it('in every dark theme every ink the dial draws with is what a display well has there: nothing changed', async () => {
      const chain = await digits()
      const at = chain.findIndex((e) => e.classes.includes('ch-readout'))
      const well = chain.map((e, i) => (i === at && !e.classes.includes('well') ? { ...e, classes: [...e.classes, 'well'] } : e))
      const INKS = ['--readout', '--tx', '--text-faint', '--text-dim', '--state-pending', '--focus-ring', '--accent', '--bg-elev', '--border']
      const bad = ALL.filter((m) => baseTheme(m) === 'dark').flatMap((m) => {
        const now = tokensOf(chain, m)
        const then = tokensOf(well, m)
        return INKS.filter((k) => expandWith(now, `var(${k})`) !== expandWith(then, `var(${k})`)).map((k) => `${m} ${k}`)
      })
      expect(bad).toEqual([])
    })

    it('stand as far in from the side as in a display well: without its bezel they were 8 px further left', async () => {
      const chain = await digits()
      const at = chain.findIndex((e) => e.classes.includes('ch-readout'))
      expect(win(chain.slice(0, at + 1), 'dark', 'padding')?.value).toBe('0 var(--space-2)')
    })
  })
}
