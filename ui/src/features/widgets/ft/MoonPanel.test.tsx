// @vitest-environment jsdom
//
// THE MOON PANEL (features/widgets/ft/MoonPanel):
//   · one height in every mode, on every band, with and without a DX grid and in every state line, computed from the
//     fixed heights cockpit-panes.css gives the lines it draws (jsdom lays nothing out; ui/probe/moon-probe.mjs
//     measures the same states in Chrome);
//   · its figures are the station's answer, asked for the DX grid on screen, while FT is the screen on screen;
//   · it transmits nothing: no control in it is a transmit control, and a Doppler method picked sends nothing, stays on
//     None and says so in words;
//   · the decode line says how JT65 or Q65 decodes now, and why the moonbounce way does not apply where it does not.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import * as api from '../../../api'
import { DOPPLER_METHODS, MoonPanel } from './MoonPanel'
import { FtFrameProvider, type FtFrameActions } from './ftFrame'
import { publishFtSlices } from '../../selfFed/ft'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { widgetById } from '../registry'
import { controlsIn, txControls } from '../txSweep.testkit'
import { t } from '../../../i18n'
import type { MoonStatus, RadioStatus, Tier } from '../../../types'

const NOW = 1_800_000_000
const at = (h: number) => NOW + h * 3600
const UP: MoonStatus = {
  track: null, azDeg: 123.4, elDeg: 31.2, window: null, dx: null,
  pass: { start: at(-2), end: at(4) + 600, openNow: true }, selfDopplerHz: -424.4, echoDelayS: 2.519,
}
const WITH_DX: MoonStatus = { ...UP, dx: { azDeg: 251.2, elDeg: 18.1, dopplerHz: -307.3 }, window: { start: at(-1), end: at(2), openNow: true } }
const DOWN: MoonStatus = { ...UP, elDeg: -12.5, pass: { start: at(5), end: at(12), openNow: false } }

const JT65B = { submode: 1, ftolHz: 50, sync: 0 }
type On = { tier?: Tier; band?: string; dialMhz?: number; eme?: RadioStatus['emeDecode']; periodSecs?: number }
function publish({ tier = 'JT65', band = '2m', dialMhz = 144.12, eme, periodSecs = 60 }: On) {
  publishFtSlices({
    ...FULL_FT,
    decodes: { ...FULL_FT.decodes, tier, periodSecs },
    waterfall: { ...FULL_FT.waterfall, tier },
    radio: { ...FULL_FT.radio, band, dialMhz, emeDecode: eme },
  })
}
const moonStatus = vi.mocked(api.getMoonStatus)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW * 1000 })
  localStorage.clear()
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
  moonStatus.mockReset().mockResolvedValue(UP)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  vi.useRealTimers()
})

async function draw(on: On, moon: MoonStatus | null, actions: Partial<FtFrameActions> = {}) {
  publish(on)
  moonStatus.mockResolvedValue(moon)
  const ui = (a: Partial<FtFrameActions>) => (
    <FtFrameProvider actions={{ onCall: () => {}, active: true, ...a }}>
      <MoonPanel instance="t" />
    </FtFrameProvider>
  )
  const r = render(ui(actions))
  for (let i = 0; i < 3; i++) await act(async () => {})
  return { ...r, again: async (a: Partial<FtFrameActions>) => { r.rerender(ui(a)); for (let i = 0; i < 3; i++) await act(async () => {}) } }
}

// ── The height, computed ───────────────────────────────────────────────────────────────────────────────────────────

const sheet = readFileSync(join(__dirname, '../../../cockpit-panes.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** The one fixed height, in em, the sheet gives a class of the panel, or null. */
function heightOf(cls: string): number | null {
  const body = new RegExp(`(?:^|\\})\\s*\\.${cls}\\s*\\{([^}]*)\\}`).exec(sheet)?.[1]
  const h = body && /(?:^|[;\s])height:\s*([\d.]+)em/.exec(body)?.[1]
  return h ? Number(h) : null
}
/** What an element takes: its own fixed height, else its children's together. A line with neither is not of a known height. */
function tall(el: Element): number {
  for (const c of el.classList) {
    const h = heightOf(c)
    if (h != null) return h
  }
  // The methods wrap by the panel's width alone: their names are the same in every state, so they count as one line.
  if (el.classList.contains('moon-methods')) return heightOf('moon-method')!
  expect(el.children.length, `<${el.tagName.toLowerCase()} class="${el.className}"> has no fixed height`).toBeGreaterThan(0)
  return [...el.children].reduce((sum, c) => sum + tall(c), 0)
}
const bodyHeight = (root: ParentNode) => Number(tall(root.querySelector('.moon-body')!).toFixed(3))

describe('one height, whatever it says', () => {
  const STATES: Array<[string, On, MoonStatus | null, string | null]> = [
    ['FT8 on 20 m, no DX grid', { tier: 'FT8', band: '20m', dialMhz: 14.074 }, UP, null],
    ['FT8 with a DX grid', { tier: 'FT8', band: '20m', dialMhz: 14.074 }, WITH_DX, 'JN02'],
    ['JT65 on 2 m, no DX grid', { eme: JT65B }, UP, null],
    ['JT65 on 2 m with a DX grid', { eme: JT65B }, WITH_DX, 'JN02'],
    ['JT65 on 20 m', { band: '20m', dialMhz: 14.076, eme: JT65B }, WITH_DX, 'JN02'],
    ['Q65', { tier: 'Q65', eme: { submode: 1, ftolHz: 100 } }, WITH_DX, 'JN02'],
    ['the Moon down', { eme: JT65B }, DOWN, null],
    ['the Moon down with a DX grid and no window', { eme: JT65B }, { ...DOWN, dx: WITH_DX.dx, window: null }, 'JN02'],
    ['a later window', { eme: JT65B }, { ...WITH_DX, window: { start: at(20), end: at(24), openNow: false } }, 'JN02'],
    ['no grid of its own', { eme: JT65B }, null, null],
    ['no Moon for 48 hours', { eme: JT65B }, { ...DOWN, pass: null }, null],
  ]

  it('the same in every mode, with and without a DX grid, and in every state line', async () => {
    const heights = new Map<string, number>()
    for (const [name, on, moon, dxGrid] of STATES) {
      const { container, unmount } = await draw(on, moon, { dxGrid })
      heights.set(name, bodyHeight(container))
      // A method picked: the other state line.
      fireEvent.click(screen.getByRole('radio', { name: DOPPLER_METHODS[1] }))
      expect(container.querySelector('.moon-panel')!.getAttribute('data-moon-state'), name).toBe('notYet')
      heights.set(`${name}, a method picked`, bodyHeight(container))
      unmount()
    }
    expect(heights.size).toBe(STATES.length * 2)
    expect(new Set(heights.values()), JSON.stringify([...heights])).toEqual(new Set([heights.get(STATES[0][0])!]))
    expect([...heights.values()][0]).toBeGreaterThan(10)
  })

  it('every fixed height is a height, never a floor a sentence could push past, and a sentence is cut at two lines', () => {
    for (const cls of ['moon-line', 'moon-dx', 'moon-two', 'moon-method']) expect(heightOf(cls), cls).not.toBeNull()
    expect(sheet).not.toMatch(/\.moon-[a-z]+\s*\{[^}]*min-height/)
    const own = readFileSync(join(__dirname, 'moon.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(own, 'a height belongs in cockpit-panes.css').not.toMatch(/[\s;{](min-|max-)?height:/)
    expect(own).toMatch(/\.moon-two\s*\{[^}]*-webkit-line-clamp: 2/)
  })
})

// ── What it says ───────────────────────────────────────────────────────────────────────────────────────────────────

const text = (root: ParentNode) => root.querySelector('.moon-body')!.textContent!.replace(/\s+/g, ' ')

describe('the figures', () => {
  it('are the station’s answer for the DX grid on screen, asked again every ten seconds', async () => {
    const { container } = await draw({ eme: JT65B }, WITH_DX, { dxGrid: 'jn02' })
    expect(moonStatus).toHaveBeenLastCalledWith('JN02')
    for (const s of ['Az 123.4°', 'El 31.2°', 'up for 4 h 10 min', 'Self Doppler -424 Hz', 'Echo delay 2.52 s', 'DX JN02', 'Az 251°', 'El 18°', 'DX Doppler -307 Hz', 'Both see the Moon until 10:00 UTC'])
      expect(text(container)).toContain(s)
    const asked = moonStatus.mock.calls.length
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)))
    expect(moonStatus.mock.calls.length).toBe(asked + 1)
  })

  it('an answer for the earlier DX grid is not drawn as the new one’s, nor a shift from another band', async () => {
    const { container, again } = await draw({ eme: JT65B }, WITH_DX, { dxGrid: 'JN02' })
    moonStatus.mockReturnValue(new Promise(() => {}))
    await again({ dxGrid: 'PM95' })
    expect(text(container)).not.toContain('-307')
    expect(text(container)).not.toContain('Both see the Moon')
    expect(text(container)).toContain('-424 Hz')
    await act(async () => publish({ band: '23cm', dialMhz: 1296.12, eme: JT65B }))
    expect(text(container)).not.toContain('-424')
    expect(text(container)).toContain('Az 123.4°')
  })

  it('without a DX grid it asks for one; without the operator’s own, for that', async () => {
    const a = await draw({ eme: JT65B }, UP)
    expect(text(a.container)).toContain('Enter a DX grid for the DX figures')
    a.unmount()
    const b = await draw({ eme: JT65B }, null)
    expect(text(b.container)).toContain('Set your grid in Settings for the Moon figures')
    expect(text(b.container)).toContain('Self Doppler —')
  })

  it('the Moon down: when it rises', async () => {
    const { container } = await draw({ eme: JT65B }, DOWN)
    expect(text(container)).toContain('down, rises 13:00 UTC')
  })

  it('asks nothing while FT is not the screen on screen', async () => {
    await draw({ eme: JT65B }, UP, { active: false })
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)))
    expect(moonStatus).not.toHaveBeenCalled()
  })
})

describe('the compact form', () => {
  it('is where the Moon is, the own echo and the state line, at one height in every state too', async () => {
    publish({ eme: JT65B })
    const heights = new Set<number>()
    for (const [moon, dxGrid] of [[UP, null], [WITH_DX, 'JN02'], [DOWN, null], [null, null]] as const) {
      moonStatus.mockResolvedValue(moon)
      const { container, unmount } = render(
        <FtFrameProvider actions={{ onCall: () => {}, active: true, dxGrid }}>
          <MoonPanel instance="t" settings={{ form: 'compact' }} />
        </FtFrameProvider>,
      )
      for (let i = 0; i < 3; i++) await act(async () => {})
      expect(text(container)).toContain('Self Doppler')
      expect(text(container)).not.toContain('Sked')
      expect(container.querySelectorAll('input')).toHaveLength(0)
      expect(screen.getByRole('status').textContent).toBe(t('moon.state.off'))
      heights.add(bodyHeight(container))
      unmount()
    }
    expect(heights.size).toBe(1)
  })
})

describe('the decode line', () => {
  it.each<[string, On, string, string]>([
    ['JT65 on 2 m', { eme: { submode: 1, ftolHz: 50, sync: -1 } }, 'JT65B · F Tol 50 · Sync -1', 'Set under More'],
    ['JT65 on 20 m', { band: '20m', dialMhz: 14.076, eme: { submode: 0, ftolHz: 50, sync: 0 } }, 'JT65A · F Tol 50 · Sync 0', 'JT65 below 50 MHz decodes the HF way'],
    ['Q65 at 60 s', { tier: 'Q65', eme: { submode: 1, ftolHz: 100 } }, 'Q65-60B · F Tol 100', 'Set under More'],
    ['FT8', { tier: 'FT8' }, 'FT8', 'Moonbounce is worked in JT65 or Q65'],
    ['JT65 with its controls not shown', {}, 'JT65', ''],
  ])('%s', async (_, on, line, why) => {
    const { container } = await draw(on, UP)
    const [first, second] = [...container.querySelectorAll('.moon-block')[0].children].map((c) => c.textContent!)
    expect(first).toBe(line)
    if (why) expect(second).toContain(why)
    else expect(second).toBe('')
  })
})

describe('the Doppler methods, and what the panel may do', () => {
  it('a method picked sends nothing, stays on None and says that steering is not in this version; None takes it back', async () => {
    const { container } = await draw({ eme: JT65B }, WITH_DX, { dxGrid: 'JN02' })
    const radio = (n: string) => screen.getByRole('radio', { name: n }) as HTMLInputElement
    expect(DOPPLER_METHODS.map((m) => radio(m).checked)).toEqual([true, false, false])
    const status = () => screen.getByRole('status').textContent
    expect(status()).toBe(t('moon.state.off'))
    const calls = () => Object.entries(api).filter(([, f]) => vi.isMockFunction(f) && f !== api.getMoonStatus).flatMap(([n, f]) => vi.mocked(f as () => void).mock.calls.map(() => n))
    const before = calls()
    for (const m of DOPPLER_METHODS.slice(1)) {
      fireEvent.click(radio(m))
      expect(DOPPLER_METHODS.map((x) => radio(x).checked), m).toEqual([true, false, false])
      expect(status(), m).toBe(t('moon.state.notYet'))
    }
    expect(calls()).toEqual(before)
    expect(text(container)).toContain('Sked 144.12000')
    expect(text(container)).toContain('Rx 0 Hz')
    expect(text(container)).toContain('Tx 0 Hz')
    fireEvent.click(radio(DOPPLER_METHODS[0]))
    expect(status()).toBe(t('moon.state.off'))
  })

  it('holds no transmit and no stop control, and the registry says it never transmits, on FT’s screen alone', async () => {
    const { container } = await draw({ eme: JT65B }, WITH_DX, { dxGrid: 'JN02', paneClose: () => ({ onRemove: () => {} }) })
    expect(controlsIn(container).length).toBeGreaterThan(3)
    expect(txControls('moon', container)).toEqual([])
    const def = widgetById('moon')!
    expect([def.transmits, def.frames, def.role, def.remote]).toEqual(['never', ['ft'], 'content', false])
  })
})
