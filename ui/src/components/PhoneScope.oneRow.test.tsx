// @vitest-environment jsdom
//
// THE ONE-ROW SCOPE HEAD (PhoneScope `oneRow`; Phone and CW on a laptop-wide window): G, Z, 3-D, pause, the scroll
// direction, the source badge and the dB read-out stand behind ⚙, and HiDef and CW's S reading stay in the row.
// Nothing is lost: with ⚙ open every control of the full scope is there under the same name. And a hidden control
// that is not at its default is written on the closed ⚙, in its look and in its name, so a paused scope never looks
// broken. Where the row stands and how wide it is are the browser's (probe/scopehead-probe.mjs), and so are the badge
// and the dB read-out behind the ⚙, which need a drawn picture.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PhoneScope } from './PhoneScope'

const src = vi.hoisted(() => ({ source: 'civ' }))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) mod[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  let seq = 0
  const frame = async () => ({ seq: ++seq, tMs: seq * 50, source: src.source, loHz: src.source === 'civ' ? 14_049_000 : 0, hiHz: src.source === 'civ' ? 14_099_000 : 4000, scale: { kind: 'relative' }, bins: Array.from({ length: 256 }, (_, i) => (i % 40 === 0 ? 0.9 : 0.2)) })
  return { ...mod, getScopeFrame: vi.fn(frame), getAudioScopeFrame: vi.fn(frame) }
})

beforeEach(() => {
  localStorage.clear()
  src.source = 'civ'
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

const mount = async (oneRow: boolean, cockpit: 'phone' | 'cw' = 'phone') => {
  render(<PhoneScope cockpit={cockpit} oneRow={oneRow} hideSmeter={cockpit === 'phone'} transmitting={false} theme="dark" smeterDb={0} dialHz={14_074_000} viewLoHz={-25_000} viewHiHz={25_000} />)
  await act(async () => {
    await new Promise((r) => setTimeout(r, 400))
  })
}
const gear = () => screen.getByRole('button', { name: /^Display settings/ })
/** Every control's name: what a screen reader says and the title a pointer gets, the ⚙'s own state aside. */
const controls = () =>
  [...document.querySelectorAll('.ph-scope button, .ph-scope select, .ph-scope input')]
    .map((e) => e.getAttribute('aria-label')?.replace(/^(Display settings).*/, '$1') ?? `${e.textContent} | ${(e as HTMLElement).title}`)
    .sort()
const button = (title: RegExp) => screen.getAllByRole('button').find((b) => title.test(b.title))!
const row = () => document.querySelector<HTMLElement>('.ph-scope-smeter')!

describe('the one-row scope head', () => {
  for (const cockpit of ['phone', 'cw'] as const) {
    it(`${cockpit}: closed, the row holds none of the set-once controls; open, every control of the full scope is there by name`, async () => {
      if (cockpit === 'cw') src.source = 'audio'
      await mount(false, cockpit)
      fireEvent.click(gear())
      const full = controls()
      expect(full.length, 'the full scope has controls to compare').toBeGreaterThan(8)
      cleanup()
      await mount(true, cockpit)
      expect(within(row()).queryAllByRole('slider')).toEqual([])
      expect(document.querySelector('.ph-scope-src, .ph-scope-dyn')).toBeNull()
      expect([...row().querySelectorAll('button')].filter((b) => /3D|Pause|Scrolls/.test(b.title + b.textContent))).toEqual([])
      if (cockpit === 'cw') {
        expect(within(row()).getByText('S9'), 'the S reading stays in the row').toBeTruthy()
        expect(row().querySelector('button[title*="HiDef"], button[aria-pressed]'), 'HiDef stays in the row').not.toBeNull()
      }
      fireEvent.click(gear())
      expect(controls()).toEqual(full)
      // Reached by Tab from the ⚙: none of them is taken out of the tab order, and they come after it.
      for (const e of document.querySelectorAll('.ph-scope-gear button, .ph-scope-gear input, .ph-scope-gear select')) {
        expect((e as HTMLElement).tabIndex).toBe(0)
        expect(gear().compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    })
  }

  it('at its defaults the closed ⚙ says nothing more than its name', async () => {
    await mount(true)
    expect(gear().textContent).toBe('⚙')
    expect(gear().getAttribute('aria-label')).toBe('Display settings')
  })

  const CASES: Array<[string, () => void, string, string]> = [
    ['paused', () => fireEvent.click(button(/^Pause/)), '⏸', 'paused'],
    ['3-D', () => fireEvent.click(button(/3D/)), '◭', '3-D view'],
    ['scrolling up', () => fireEvent.click(button(/^Scrolls? /i) ?? screen.getByText('Scrolls down')), '↑', 'Scrolls up'],
    ['G moved', () => fireEvent.change(screen.getByRole('slider', { name: 'Scope visual gain' }), { target: { value: '0.5' } }), 'G', 'G'],
    ['Z moved', () => fireEvent.change(screen.getByRole('slider', { name: 'Scope visual zero (floor)' }), { target: { value: '0.5' } }), 'Z', 'Z'],
  ]
  for (const [what, set, mark, said] of CASES) {
    it(`${what}: the closed ⚙ shows it and says it`, async () => {
      await mount(true)
      fireEvent.click(gear())
      set()
      fireEvent.click(gear())
      expect(gear().getAttribute('aria-expanded')).toBe('false')
      expect(gear().textContent).toBe(`⚙${mark}`)
      expect(gear().getAttribute('aria-label')).toBe(`Display settings (changed: ${said})`)
      expect(gear().title).toContain(said)
    })
  }

  it('control: the full scope’s ⚙ keeps its plain face with the same settings changed, its buttons being in the row', async () => {
    await mount(false)
    fireEvent.click(button(/^Pause/))
    expect(gear().textContent).toBe('⚙')
  })
})
