// @vitest-environment jsdom
//
// THE PHONE AND CW TUNING ROW IS ONE GROUP. The row holds the tuning strip (the nudges, the step, A/B, RIT, XIT)
// and then its occasional controls (the amplifier, the memories, Rec). On a wide window they stood at the row's
// two ends with the window's spare width between them, and an unnamed level bar stood against the amplifier's
// Operate chip, where it read as the amplifier's own state.
//   · the occasional controls follow the tuning strip: nothing in the row is pushed to its far end (no automatic
//     margin on a child, and the row itself packs from its start), computed through the real sheets;
//   · every level bar in the row is named on screen, so a bar can never read as its neighbour's state: the row
//     holds no receive meter of its own (the window's top bar shows the receive level, named, on every screen);
//   · the amplifier's group is named on screen, so Operate reads as the amplifier's state.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { cwFramed, panelsWith, phoneFramed, settle, snap, type Case } from './stop-line.testkit'
import { chainOf, parseRules, winnerAt } from '../cssCascade'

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
const valueOn = (el: Element, ...props: string[]) => winnerAt(RULES, 'dark', chainOf(el), ...props)?.value ?? null

const radio = snap.radio as unknown as Record<string, unknown>
beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  radio.amp = { family: 'spe', model: '13K', linked: true, reason: '', operate: true, transmitting: false, outputWatts: 0, bandLabel: '10m' }
})
afterEach(() => {
  delete radio.amp
  cleanup()
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
for (const [view, c] of [['phone', phoneFramed], ['cw', cwFramed]] as Array<[string, Case<any>]>) {
  describe(`${view}: the tuning row`, () => {
    it('is one group: nothing in it is pushed to the far end', async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const row = document.querySelector('.radio-tune.panel')!
      expect(row, 'the tuning row').not.toBeNull()
      expect(row.querySelector('.tuning-strip'), 'the tuning strip leads it').toBe(row.firstElementChild)
      expect(row.querySelector('.amp-strip'), 'the amplifier is in the row').not.toBeNull()
      expect(valueOn(row, 'justify-content') ?? 'normal', 'the row packs from its start').toMatch(/^(normal|flex-start|start)$/)
      for (const el of [row, ...row.querySelectorAll('*')]) {
        for (const side of ['margin-left', 'margin-right', 'margin-inline-start', 'margin-inline-end', 'margin', 'margin-inline']) {
          const v = valueOn(el, side)
          expect(v == null || !/\bauto\b/.test(v), `${el.className || el.tagName}: ${side}: ${v} pushes it to the row's end`).toBe(true)
        }
      }
    })

    it('names every level bar and the amplifier on screen', async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const row = document.querySelector('.radio-tune.panel')!
      // A bar with no word of its own beside the amplifier reads as the amplifier's state.
      for (const meter of row.querySelectorAll('.level-meter, [role="meter"], meter, progress')) {
        const box = meter.closest('label, [role="group"]')
        expect(box?.textContent?.trim(), 'a level bar in the tuning row has no name on screen').toBeTruthy()
      }
      const amp = row.querySelector('.amp-strip')!
      const cap = amp.querySelector('.amp-strip-cap')
      expect(cap?.textContent?.trim(), 'the amplifier group says what it is').toBeTruthy()
      expect(amp.firstElementChild, 'its name leads the group').toBe(cap)
    })
  })
}

describe('the amplifier strip outside the tuning row', () => {
  it('keeps its width: no caption where a header stands above Stop TX', async () => {
    const { AmpStrip } = await import('./AmpStrip')
    const { render } = await import('@testing-library/react')
    const { container } = render(<AmpStrip amp={radio.amp as never} />)
    expect(container.querySelector('.amp-strip')).not.toBeNull()
    expect(container.querySelector('.amp-strip-cap')).toBeNull()
  })
})
