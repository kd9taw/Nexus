// @vitest-environment jsdom
//
// FT'S RADIO LINE (features/widgets/ft/RadioLine), the shell's slot (shell/shellSlots) and the tool homes in
// use (toolHomes): the line's rows are the frame's width class alone; each tool group stands in one home; the
// tier group pins the last other mode and keeps MSK144's period place; the handlers are the frame's; nothing
// in it comes and goes with the radio's state; the shell's row is untouched until the line holds its slot.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import * as api from '../../../api'
import { FtTierGroup, OTHER_TIERS, RadioLineWidget, TEMPO_TIERS, radioLineRows } from './RadioLine'
import { WaterfallWidget } from './FtWidgets'
import { FtFrameProvider, type FtFrameActions } from './ftFrame'
import { FrameInfoProvider, type FrameInfo } from '../../boards/BoardFrame'
import { ShellSlotHost } from '../../../shell/shellSlots'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'
import { publishFtSlices } from '../../selfFed/ft'
import { BOARD_TIERS, type BoardTier } from '../../boards/boardGrid'
import { t } from '../../../i18n'
import { DigitalLine } from '../../../components/digitalScreen'

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

const ON_BOARD = new Set(['radioLine', 'waterfall', 'callRoster'])
function line(tier: BoardTier | null, actions: Partial<FtFrameActions> = {}, widgets: ReadonlySet<string> = ON_BOARD, shell = false) {
  const info: FrameInfo = { tier, widgets }
  return render(
    <>
      {shell && <ShellSlotHost name="modeTools" className="shell-group mode-tools" />}
      <FrameInfoProvider value={info}>
        <FtFrameProvider actions={{ onCall: () => {}, ...actions }}>
          <RadioLineWidget instance="t" />
        </FtFrameProvider>
      </FrameInfoProvider>
    </>,
  )
}
const lineEl = () => document.querySelector<HTMLElement>('.radio-line')!
const groups = () => [...lineEl().querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'))
const DECODE = () => t('radioLine.decodeTools.aria')
const STATION = () => t('radioLine.stationTools.aria')

describe('rows by the frame’s width class alone', () => {
  it('two below md, one from md', () => {
    expect(BOARD_TIERS.map(radioLineRows)).toEqual([2, 2, 1, 1, 1, 1, 1])
    expect(radioLineRows(null)).toBe(2)
    for (const tier of BOARD_TIERS) {
      line(tier)
      expect(lineEl().getAttribute('data-rows'), tier).toBe(String(radioLineRows(tier)))
      expect(lineEl().querySelectorAll(':scope > .rl-row').length, tier).toBe(radioLineRows(tier))
      cleanup()
    }
  })
})

describe('one home per tool group', () => {
  it('from xl both groups stand in the line and there is no More', () => {
    line('xl')
    expect(groups()).toContain(DECODE())
    expect(groups()).toContain(STATION())
    expect(screen.queryByRole('button', { name: t('radioLine.more.label') })).toBeNull()
  })

  it('at md with a waterfall: decode tools in the waterfall’s title bar, station tools in the shell’s row, folded behind Radio ▾', async () => {
    line('md', {}, ON_BOARD, true)
    expect(groups()).not.toContain(DECODE())
    expect(groups()).not.toContain(STATION())
    const slot = document.querySelector('[data-shell-slot="modeTools"]')!
    expect(slot, 'the line did not take the shell’s slot').not.toBeNull()
    const radio = within(slot as HTMLElement).getByRole('button', { name: new RegExp(`^${t('radioLine.radio.label')}`) })
    expect(within(slot as HTMLElement).queryByRole('group', { name: STATION() }), 'folded: not on the row itself').toBeNull()
    fireEvent.pointerDown(radio, { button: 0, ctrlKey: false })
    expect(await screen.findByRole('group', { name: STATION() })).toBeTruthy()
    cleanup()
    // The waterfall draws the decode tools in its title bar, because the line stands on the board.
    render(
      <FrameInfoProvider value={{ tier: 'md', widgets: ON_BOARD }}>
        <WaterfallWidget instance="w" />
      </FrameInfoProvider>,
    )
    expect(screen.getAllByRole('group', { name: DECODE() }).length).toBe(1)
    cleanup()
    // CONTROL: a board with no radio line has no decode tools to give the waterfall.
    render(
      <FrameInfoProvider value={{ tier: 'md', widgets: new Set(['waterfall']) }}>
        <WaterfallWidget instance="w" />
      </FrameInfoProvider>,
    )
    expect(screen.queryByRole('group', { name: DECODE() })).toBeNull()
  })

  it('the waterfall popped out while TX is armed (still on the board as drawn): the decode tools are in More ▾, never in the re-dock bar', async () => {
    const popped = { waterfall: { state: 'popped' as const, onPopOut: () => {}, onRedock: () => {} } }
    line('md', popped, ON_BOARD, true)
    expect(groups()).not.toContain(DECODE())
    fireEvent.pointerDown(lineEl().querySelector<HTMLElement>('.rl-more')!, { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    const decode = within(menu).getByRole('group', { name: DECODE() })
    expect(within(decode).getAllByRole('spinbutton').length, 'Rx and Tx').toBe(2)
    cleanup()
    // The waterfall's slot draws the re-dock bar and nothing else: no copy there.
    render(
      <FrameInfoProvider value={{ tier: 'md', widgets: ON_BOARD }}>
        <FtFrameProvider actions={{ onCall: () => {}, ...popped }}>
          <WaterfallWidget instance="w" />
        </FtFrameProvider>
      </FrameInfoProvider>,
    )
    expect(document.querySelector('.wf-redock')).not.toBeNull()
    expect(screen.queryByRole('group', { name: DECODE() })).toBeNull()
  })

  it('at md with no shell slot (a pop-out) and no waterfall, both groups are in More ▾, and nowhere else', () => {
    line('md', {}, new Set(['radioLine']), false)
    expect(groups()).not.toContain(DECODE())
    expect(groups()).not.toContain(STATION())
    expect(document.querySelector('[data-shell-slot]')).toBeNull()
    expect(screen.getByRole('button', { name: t('radioLine.more.label') })).toBeTruthy()
  })
})

describe('the clarifiers’ one home', () => {
  const RADIO = (over: Record<string, unknown> = {}) =>
    act(() => publishFtSlices({ ...FULL_FT, radio: { ...FULL_FT.radio, catOk: true, ritHz: 20, xitHz: -30, ...over } as typeof FULL_FT.radio }))
  const stripClar = () => [...lineEl().querySelectorAll('.tuning-strip .tuning-clar')]
  const openMore = async () => {
    // Its name starts with More; a clarifier that is on adds itself after it.
    fireEvent.pointerDown(lineEl().querySelector<HTMLElement>('.rl-more')!, { button: 0, ctrlKey: false })
    return screen.findByRole('menu')
  }

  it('at md they stand in More ▾ only, and each row makes the strip’s own call: the value clears, − and + step 10 Hz', async () => {
    const api = await import('../../../api')
    const after = { radio: { ritHz: 0 } } as never
    vi.mocked(api.setRit).mockResolvedValue(after)
    vi.mocked(api.setXit).mockResolvedValue(after)
    const onSnap = vi.fn()
    line('md', { onSnap }, ON_BOARD, true)
    RADIO()
    expect(stripClar().length, 'not in the strip at md').toBe(0)
    const menu = await openMore()
    const item = (name: string | RegExp) => within(menu).getByRole('menuitem', { name })
    fireEvent.click(item(/^RIT \+20/))
    fireEvent.click(item(t('cockpit.tuning.rit.down.aria')))
    fireEvent.click(item(t('cockpit.tuning.rit.up.aria')))
    fireEvent.click(item(/^XIT -30/))
    fireEvent.click(item(t('cockpit.tuning.xit.down.aria')))
    fireEvent.click(item(t('cockpit.tuning.xit.up.aria')))
    expect(vi.mocked(api.setRit).mock.calls).toEqual([[0], [10], [30]])
    expect(vi.mocked(api.setXit).mock.calls).toEqual([[0], [-40], [-20]])
    await act(async () => {})
    expect(onSnap).toHaveBeenCalledTimes(6)
    expect(onSnap).toHaveBeenCalledWith(after)
    // Every row leaves the menu open, so a clarifier walks in steps.
    expect(screen.getByRole('menu')).toBe(menu)
  })

  it('at md, CAT down greys every row and a radio with no XIT has no XIT rows, as in the strip', async () => {
    line('md', {}, ON_BOARD, true)
    RADIO({ catOk: false, xitUnsupported: true })
    const menu = await openMore()
    const rows = within(menu).getAllByRole('menuitem').filter((r) => /RIT|XIT/.test(r.textContent ?? ''))
    expect(rows.map((r) => r.textContent)).toEqual(['RIT +20', t('cockpit.tuning.rit.down.aria').replace(/^/, '−'), t('cockpit.tuning.rit.up.aria').replace(/^/, '+')])
    for (const r of rows) expect(r.getAttribute('aria-disabled'), r.textContent ?? '').toBe('true')
  })

  it('at md a clarifier that is on shows on the More ▾ trigger itself, by name and offset; off, the trigger is plain', () => {
    line('md', {}, ON_BOARD, true)
    const more = () => lineEl().querySelector<HTMLElement>('.rl-row .rl-more')!
    RADIO({ ritHz: 120, xitHz: 0 })
    // Lit in view (a dot, so the line keeps its fit), and named: the trigger's name and its title carry the offset.
    expect(more().querySelector('.rl-more-clar-dot')).not.toBeNull()
    expect(within(lineEl()).getByRole('button', { name: /RIT \+120/ })).toBe(more())
    expect(more().title).toContain('RIT +120')
    expect(more().textContent).toContain('RIT +120')
    expect(more().textContent).not.toContain('XIT')
    RADIO({ ritHz: 0, xitHz: -50 })
    expect(more().textContent).toContain('XIT -50')
    expect(more().textContent).not.toContain('RIT')
    RADIO({ ritHz: 20, xitHz: -30 })
    expect(more().textContent).toContain('RIT +20')
    expect(more().textContent).toContain('XIT -30')
    // Off: no badge. A radio with no XIT shows none for it, as the menu draws no XIT rows.
    // Off: the dot's place is kept, dark (so nothing on the row moves sideways when one comes on), and the name and
    // title say nothing of a clarifier.
    RADIO({ ritHz: 0, xitHz: 0 })
    expect(more().querySelector('.rl-more-clar')?.getAttribute('data-on')).toBe('false')
    expect(more().querySelector('.rl-more-clar-dot'), 'the dot keeps its place').not.toBeNull()
    expect(more().querySelectorAll('.sr-only').length).toBe(0)
    expect(more().title).toBe(t('radioLine.more.title'))
    RADIO({ ritHz: 0, xitHz: -50, xitUnsupported: true })
    expect(more().querySelector('.rl-more-clar')?.getAttribute('data-on')).toBe('false')
  })

  it('at md a caption under the dial, its place always kept, reads the clarifiers that are on, as the strip reads them', () => {
    line('md', {}, ON_BOARD, true)
    // Inside the dial's display well, under the number; hidden from assistive tech (More ▾'s name carries the offsets).
    const cap = () => lineEl().querySelector<HTMLElement>('.rl-dial .ch-readout.well > .rl-dial-clar')
    const words = () => [...cap()!.querySelectorAll('.rl-dial-clar-item')].map((e) => e.textContent)
    RADIO({ ritHz: 120, xitHz: 0 })
    expect(cap(), 'no caption in the dial’s well at md').not.toBeNull()
    expect(cap()!.getAttribute('aria-hidden')).toBe('true')
    expect(words()).toEqual(['RIT +120'])
    RADIO({ ritHz: 0, xitHz: -50 })
    expect(words()).toEqual(['XIT -50'])
    RADIO({ ritHz: 120, xitHz: -50 })
    expect(words()).toEqual(['RIT +120', 'XIT -50'])
    // Off: the caption keeps its place, empty, so nothing moves when one comes on.
    RADIO({ ritHz: 0, xitHz: 0 })
    expect(cap()).not.toBeNull()
    expect(words()).toEqual([])
    // A rig with no XIT: none for it, as the strip and the menu draw none.
    RADIO({ ritHz: 0, xitHz: -50, xitUnsupported: true })
    expect(words()).toEqual([])
    // CAT down: the strip still reads the offsets (its buttons greyed), and so does the caption.
    RADIO({ catOk: false, ritHz: 30, xitHz: 0 })
    expect(words()).toEqual(['RIT +30'])
  })

  it('at lg (1920) too they stand in More ▾ only, lit on its trigger and read by the dial’s caption', async () => {
    // The shell's slot and a waterfall on the board, as on the main screen: More ▾ holds the clarifiers alone.
    line('lg', {}, ON_BOARD, true)
    RADIO({ ritHz: 120, xitHz: -50 })
    expect(stripClar().length, 'not in the strip at lg').toBe(0)
    const more = lineEl().querySelector<HTMLElement>('.rl-row .rl-more')!
    expect(more.querySelector('.rl-more-clar')?.getAttribute('data-on')).toBe('true')
    expect(more.title).toContain('RIT +120')
    expect([...lineEl().querySelectorAll('.rl-dial .ch-readout.well > .rl-dial-clar .rl-dial-clar-item')].map((e) => e.textContent)).toEqual(['RIT +120', 'XIT -50'])
    const menu = await openMore()
    expect(within(menu).getByRole('menuitem', { name: /^RIT \+120/ })).toBeTruthy()
    expect(within(menu).getByRole('menuitem', { name: /^XIT -50/ })).toBeTruthy()
  })

  it('from xl the dial has no caption and no trigger carries their state: the clarifiers read in the strip', () => {
    line('xl', {}, new Set(['radioLine']), false)
    RADIO({ ritHz: 120, xitHz: -50 })
    expect(lineEl().querySelector('.rl-dial-clar')).toBeNull()
    expect(lineEl().querySelector('.rl-more-clar')).toBeNull()
  })

  it('while the Moon steers, the big dial is where the radio is and its caption says the Sked frequency and the figure, at every width', () => {
    const moonSteer = { method: 'constant' as const, rxHz: 212, dialMhz: 144.12021, state: 'follows' }
    for (const tier of ['sm', 'md', 'lg', 'xl', 'xxl'] as const) {
      line(tier, {}, ON_BOARD, true)
      const read = () => [lineEl().querySelector('.rl-dial .readout-val')!.textContent, [...lineEl().querySelectorAll('.rl-dial-clar-item')].map((e) => e.textContent)]
      RADIO({ dialMhz: 144.12, moonSteer, ritHz: 0, xitHz: 0 })
      expect(read(), tier).toEqual(['144.12021', ['Sked 144.12000', 'Moon Rx +212']])
      // None, or ended by itself: as without it.
      RADIO({ dialMhz: 144.12, moonSteer: { method: 'none', rxHz: 0, dialMhz: 144.12, state: 'mode' }, ritHz: 0, xitHz: 0 })
      expect(read(), tier).toEqual(['144.12000', []])
      cleanup()
    }
  })

  it('on one row (md and lg) More ▾ is the line’s first control, so a row narrower than its groups cuts something else, never the clarifiers’ only home', () => {
    for (const tier of ['md', 'lg'] as const) {
      line(tier, {}, ON_BOARD, true)
      const row = lineEl().querySelector(':scope > .rl-row')!
      expect(row.firstElementChild?.querySelector('.rl-more') ?? (row.firstElementChild?.matches('.rl-more') ? row.firstElementChild : null), `More ▾ first at ${tier}`).not.toBeNull()
      cleanup()
    }
  })

  it('at every other width class they stand in the strip, and More ▾ has none', async () => {
    for (const tier of BOARD_TIERS.filter((x) => x !== 'md' && x !== 'lg')) {
      line(tier, {}, new Set(['radioLine']), false)
      RADIO()
      expect(stripClar().length, tier).toBe(2)
      const more = within(lineEl()).queryByRole('button', { name: t('radioLine.more.label') })
      if (more) {
        fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
        const menu = await screen.findByRole('menu')
        expect(within(menu).queryByRole('menuitem', { name: /^RIT / }), tier).toBeNull()
      }
      cleanup()
    }
  })
})

describe('the shell’s slot', () => {
  it('draws nothing until a line holds it, and goes when the line goes', () => {
    const { container, unmount } = render(<ShellSlotHost name="modeTools" className="shell-group mode-tools" />)
    expect(container.innerHTML).toBe('')
    unmount()
    const r = line('md', {}, ON_BOARD, true)
    expect(document.querySelector('[data-shell-slot="modeTools"]')).not.toBeNull()
    r.rerender(
      <>
        <ShellSlotHost name="modeTools" className="shell-group mode-tools" />
      </>,
    )
    expect(document.querySelector('[data-shell-slot="modeTools"]')).toBeNull()
  })

  it('a line that does not need it (xl) never takes it', () => {
    line('xl', {}, ON_BOARD, true)
    expect(document.querySelector('[data-shell-slot]')).toBeNull()
  })

  it('a hidden FT (its frame not the screen on screen) never takes it: it would draw into another screen’s row', () => {
    const r = line('md', { active: false }, ON_BOARD, true)
    expect(document.querySelector('[data-shell-slot]')).toBeNull()
    // …and takes it the moment FT is the screen again.
    r.rerender(
      <>
        <ShellSlotHost name="modeTools" className="shell-group mode-tools" />
        <FrameInfoProvider value={{ tier: 'md', widgets: ON_BOARD }}>
          <FtFrameProvider actions={{ onCall: () => {}, active: true }}>
            <RadioLineWidget instance="t" />
          </FtFrameProvider>
        </FrameInfoProvider>
      </>,
    )
    expect(document.querySelector('[data-shell-slot="modeTools"]')).not.toBeNull()
  })
})

describe('the tier group', () => {
  it('FT8 · FT4 · FT2, More modes with the six others; choosing one pins it and calls the frame’s handler once', () => {
    const onTierChange = vi.fn()
    render(<FtTierGroup tier="FT8" periodSecs={15} onTierChange={onTierChange} />)
    const pills = () => screen.getAllByRole('button', { pressed: undefined }).filter((b) => b.classList.contains('tier-btn') && !b.classList.contains('rl-more-modes')).map((b) => b.firstChild?.textContent)
    expect(pills()).toEqual(['FT8', 'FT4', 'FT2'])
    expect(screen.getByRole('button', { name: /^FT8/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'FT4' }))
    expect(onTierChange).toHaveBeenLastCalledWith('FT4')
    expect(OTHER_TIERS).toEqual(['WSPR', 'Q65', 'MSK144', 'JT65', 'FST4', 'FST4W'])
    expect(TEMPO_TIERS).toEqual(['TempoFast', 'TempoDeep'])
    cleanup()
    // A pinned other mode, as a fourth pill, read back per window.
    localStorage.setItem('nexus.ft.lastOtherTier', 'Q65')
    render(<FtTierGroup tier="Q65" periodSecs={15} onTierChange={onTierChange} />)
    expect(pills()).toEqual(['FT8', 'FT4', 'FT2', 'Q65'])
    cleanup()
    localStorage.setItem('nexus.ft.lastOtherTier', 'FT8')
    render(<FtTierGroup tier="FT8" periodSecs={15} />)
    expect(pills(), 'a stored value that is not another mode pins nothing').toEqual(['FT8', 'FT4', 'FT2'])
  })

  it('More modes ends with Tempo’s two tiers, as the second row’s tier menu offered them here; one goes to Tempo and pins nothing', async () => {
    const onTierChange = vi.fn()
    render(<FtTierGroup tier="FT8" periodSecs={15} onTierChange={onTierChange} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: /^More modes/ }), { button: 0, ctrlKey: false })
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['BCNWSPR', 'Q65', 'MSK144', 'JT65', 'FST4', 'BCNFST4W', 'TempoFast', 'TempoDeep'])
    fireEvent.click(items[6])
    expect(onTierChange).toHaveBeenLastCalledWith('TempoFast')
    expect(localStorage.getItem('nexus.ft.lastOtherTier')).toBeNull()
  })

  it('MSK144’s period has its place whatever the tier, and its control only on MSK144', () => {
    const { rerender, container } = render(<FtTierGroup tier="FT8" periodSecs={15} />)
    expect(container.querySelector('.rl-period-slot')).not.toBeNull()
    expect(container.querySelector('.rl-period-slot select')).toBeNull()
    rerender(<FtTierGroup tier="MSK144" periodSecs={15} />)
    expect(container.querySelector('.rl-period-slot select')).not.toBeNull()
  })
})

describe('the handlers are the frame’s, and nothing comes and goes with the radio', () => {
  it('a tier pill and the source buttons call the frame’s handlers', () => {
    const onTierChange = vi.fn()
    const onSourceChange = vi.fn()
    line('xl', { onTierChange, onSourceChange })
    fireEvent.click(within(lineEl()).getByRole('button', { name: 'FT4' }))
    expect(onTierChange).toHaveBeenCalledWith('FT4')
    fireEvent.click(within(lineEl()).getByRole('button', { name: /Companion/ }))
    expect(onSourceChange).toHaveBeenCalledWith('companion')
  })

  it('the same groups and controls with CAT down, transmitting, or on MSK144', () => {
    const shape = () => [...lineEl().querySelectorAll('[role="group"], button, select, input')].map((e) => e.tagName + (e.getAttribute('role') ?? '')).length
    line('xl')
    const base = groups()
    const n = shape()
    for (const radio of [{ catOk: false }, { transmitting: true, txBusyReason: 'slot' }, { tuning: true }]) {
      act(() => publishFtSlices({ ...FULL_FT, radio: { ...FULL_FT.radio, ...radio } as typeof FULL_FT.radio }))
      expect(groups(), JSON.stringify(radio)).toEqual(base)
      expect(shape(), JSON.stringify(radio)).toBe(n)
    }
  })

  it('outside a frame it draws with no width class: two rows, tools in More, nothing that moves the rig', () => {
    render(<RadioLineWidget instance="x" />)
    expect(lineEl().getAttribute('data-rows')).toBe('2')
    fireEvent.click(within(lineEl()).getByRole('button', { name: 'FT4' }))
  })
})

describe('a control the row clips is out of the keyboard’s reach while it is clipped', () => {
  // jsdom has no layout: the row is `width` px wide and its controls stand 40 px apart, 30 px each, in document
  // order, so the ones past the row's right end are the ones its clip (contract 1) cuts. A control leaves the
  // keyboard when its CENTRE is past the edge (more than half of it hidden). At 300 px the eighth (280-310, centre
  // 295) is partly cut with most of it on screen, so it stays reachable; at 288 px the same control shows 8 of its
  // 30 px, centre past the edge, and leaves the keyboard.
  const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]'
  let width = 300
  let observers: ResizeObserverCallback[] = []
  beforeEach(() => {
    width = 300
    observers = []
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        observers.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const rect = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 30, height: 30, x: left, y: 0, toJSON: () => ({}) }) as DOMRect
      if (this.classList.contains('rl-row')) return rect(0, width)
      const row = this.closest('.rl-row')
      const i = row ? [...row.querySelectorAll(FOCUSABLE)].indexOf(this) : -1
      return i < 0 ? rect(0, 0) : rect(i * 40, i * 40 + 30)
    })
  })
  afterEach(() => vi.restoreAllMocks())

  const controls = () => [...lineEl().querySelectorAll<HTMLElement>(`.rl-row :is(${FOCUSABLE})`)]
  const rowRight = (el: HTMLElement) => (el.closest('.rl-row') as HTMLElement).getBoundingClientRect().right
  const centre = (el: HTMLElement) => (el.getBoundingClientRect().left + el.getBoundingClientRect().right) / 2
  /** Its centre past the row's end: more than half of it hidden. */
  const clipped = (el: HTMLElement) => centre(el) >= rowRight(el)
  /** Cut, but most of it on screen. */
  const partly = (el: HTMLElement) => !clipped(el) && el.getBoundingClientRect().right > rowRight(el)
  /** Clipped, but a sliver of it on screen. */
  const mostly = (el: HTMLElement) => clipped(el) && el.getBoundingClientRect().left < rowRight(el)
  const reachable = (el: HTMLElement) => el.closest('[inert]') == null
  /** At `px`, every control clipped is inert and every other is not. */
  const holds = (px: number) => {
    width = px
    act(() => observers.forEach((cb) => cb([], {} as ResizeObserver)))
    for (const el of controls()) expect(reachable(el), `${px} px: ${el.outerHTML.slice(0, 80)} clipped=${clipped(el)}`).toBe(!clipped(el))
  }

  for (const tier of ['md', 'sm'] as const) {
    it(`at ${tier}: every control clipped past its centre is inert, every one with its centre in view is not; a wider row gives them back`, () => {
      line(tier)
      const all = controls()
      expect(all.some(clipped), 'the fixture clips nothing').toBe(true)
      expect(all.some(partly), 'the fixture cuts nothing partly').toBe(true)
      expect(all.some((el) => !clipped(el)), 'the fixture shows nothing').toBe(true)
      for (const el of all) expect(reachable(el), `${el.outerHTML.slice(0, 80)} clipped=${clipped(el)}`).toBe(!clipped(el))
      // A sliver on screen (8 of 30 px) is not a control the operator can see: it leaves the keyboard too.
      holds(288)
      expect(controls().some(mostly), 'the fixture leaves no sliver on screen').toBe(true)
      // The window widens (or the zoom drops): the row's resize gives every control back.
      width = 10_000
      act(() => observers.forEach((cb) => cb([], {} as ResizeObserver)))
      for (const el of controls()) expect(reachable(el), el.outerHTML.slice(0, 80)).toBe(true)
    })
  }

  // The digital screens' line (Tempo, RTTY, PSK, JTTY, SSTV, JS8, APRS) is the same row with the same clip: Tempo's
  // XIT steps stood past a 780 px window's edge and Tab still reached them.
  for (const tier of ['md', 'sm'] as const) {
    it(`the digital screens' line (Tempo's) at ${tier}: the same, clipped controls inert and given back`, () => {
      const buttons = (n: number, name: string) => [...Array(n)].map((_, i) => <button key={i} type="button">{`${name} ${i}`}</button>)
      render(
        <FrameInfoProvider value={{ tier, widgets: new Set(['radioLine']) }}>
          <DigitalLine screen="tempo" band={buttons(2, 'band')} mode={buttons(2, 'mode')} dial={<input aria-label="dial" />} fields={buttons(4, 'XIT')} tools={buttons(3, 'tool')} />
        </FrameInfoProvider>,
      )
      const all = controls()
      expect(all.some(clipped), 'the fixture clips nothing').toBe(true)
      expect(all.some(partly), 'the fixture cuts nothing partly').toBe(true)
      expect(all.some((el) => !clipped(el)), 'the fixture shows nothing').toBe(true)
      for (const el of all) expect(reachable(el), `${el.outerHTML.slice(0, 80)} clipped=${clipped(el)}`).toBe(!clipped(el))
      width = 10_000
      act(() => observers.forEach((cb) => cb([], {} as ResizeObserver)))
      for (const el of controls()) expect(reachable(el), el.outerHTML.slice(0, 80)).toBe(true)
    })
  }

  it('More ▾ past the row’s end leaves the keyboard like any control, and comes back with the room', () => {
    // On one row More ▾ stands first, where a cut reaches it only on a row narrower than its own centre (here 10 px,
    // its centre at 15). Even there a More ▾ left live past the end would be a Tab stop no one can see (the very bug);
    // that its items are not stranded is the fit's job, not this hook's.
    line('lg', {}, new Set(['radioLine']), false)
    const more = lineEl().querySelector<HTMLElement>('.rl-row .rl-more')!
    expect(more, 'no More ▾ in the line').not.toBeNull()
    holds(10)
    expect(clipped(more), 'the fixture does not put More ▾ past the edge').toBe(true)
    expect(reachable(more)).toBe(false)
    holds(10_000)
    expect(reachable(more)).toBe(true)
  })

  it('a focused control the row comes to cut hands the keyboard to the row’s last control in view, not to the page', () => {
    width = 10_000
    line('md')
    const all = controls()
    const target = all[all.length - 2]
    act(() => target.focus())
    expect(document.activeElement).toBe(target)
    // The window narrows: the focused control is now wholly past the row's end.
    width = 300
    act(() => observers.forEach((cb) => cb([], {} as ResizeObserver)))
    expect(reachable(target)).toBe(false)
    const inView = controls().filter((el) => !clipped(el) && !(el as HTMLButtonElement).disabled)
    expect(document.activeElement).toBe(inView[inView.length - 1])
    expect(reachable(document.activeElement as HTMLElement)).toBe(true)
  })

  it('the digital screens’ line hands the keyboard on the same way', () => {
    width = 10_000
    const buttons = (n: number, name: string) => [...Array(n)].map((_, i) => <button key={i} type="button">{`${name} ${i}`}</button>)
    render(
      <FrameInfoProvider value={{ tier: 'md', widgets: new Set(['radioLine']) }}>
        <DigitalLine screen="tempo" band={buttons(2, 'band')} mode={buttons(2, 'mode')} dial={<input aria-label="dial" />} fields={buttons(4, 'XIT')} tools={buttons(3, 'tool')} />
      </FrameInfoProvider>,
    )
    const target = screen.getByRole('button', { name: 'tool 1' })
    act(() => target.focus())
    width = 300
    act(() => observers.forEach((cb) => cb([], {} as ResizeObserver)))
    expect(reachable(target)).toBe(false)
    const inView = controls().filter((el) => !clipped(el))
    expect(document.activeElement).toBe(inView[inView.length - 1])
    expect(reachable(document.activeElement as HTMLElement)).toBe(true)
  })

  it('SPLIT keeps its handlers: in view, − and + still move the offset', () => {
    width = 10_000
    line('md')
    const minus = within(lineEl()).getAllByRole('button', { name: '−' }).find((b) => b.classList.contains('ph-split-step'))!
    expect(reachable(minus)).toBe(true)
    const amt = lineEl().querySelector('.ph-split-amt')!
    const before = amt.textContent
    act(() => {
      fireEvent.click(minus)
    })
    expect(amt.textContent).not.toBe(before)
  })
})

// MSK144'S DECODE TOOLS ARE WSJT-X'S. In MSK144 WSJT-X shows the Rx box and F Tol and hides the Tx box
// (WSJT-X 3.0.2 `widgets/mainwindow.cpp:11515`, `displayWidgets(nWidgets("1011111101…"))`: the second
// widget, `TxFreqSpinBox`, is off; the third and fourth, `RxFreqSpinBox` and `sbFtol`, are on), holds Rx to
// 1400–1600 Hz in steps of 10 (`:11494-11496`), and offers F Tol 20, 50, 100, 150 … 500 (`:11513`).
describe('MSK144’s decode tools: Rx held to 1400–1600 and F Tol where Tx stands on the other modes', () => {
  const onMsk = (ftol?: number) =>
    act(() =>
      publishFtSlices({
        ...FULL_FT,
        waterfall: { ...FULL_FT.waterfall, tier: 'MSK144' },
        radio: { ...FULL_FT.radio, ...(ftol == null ? {} : { msk144FtolHz: ftol }) } as typeof FULL_FT.radio,
      }),
    )
  const decode = () => within(lineEl()).getByRole('group', { name: DECODE() })
  const FTOL = () => t('operate.header.msk144Ftol.aria')
  const RX = () => t('operate.header.df.aria', { label: 'Rx' })
  const TX = () => t('operate.header.df.aria', { label: 'Tx' })

  it('on FT8 the tools are Rx and Tx, and there is no F Tol', () => {
    line('xl')
    expect(within(decode()).getByRole('spinbutton', { name: TX() })).toBeTruthy()
    expect(within(decode()).queryByRole('combobox', { name: FTOL() })).toBeNull()
    const rx = within(decode()).getByRole('spinbutton', { name: RX() }) as HTMLInputElement
    expect([rx.min, rx.max, rx.step]).toEqual(['200', '4000', '1'])
  })

  it('on MSK144 F Tol stands in Tx’s place with WSJT-X’s values, at the default until one is set', () => {
    line('xl')
    onMsk()
    expect(within(decode()).queryByRole('spinbutton', { name: TX() }), 'WSJT-X hides the Tx box in MSK144').toBeNull()
    const ftol = within(decode()).getByRole('combobox', { name: FTOL() }) as HTMLSelectElement
    expect([...ftol.options].map((o) => Number(o.value))).toEqual([20, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500])
    expect(ftol.value, 'WSJT-X’s default').toBe('50')
    onMsk(200)
    expect((within(decode()).getByRole('combobox', { name: FTOL() }) as HTMLSelectElement).value).toBe('200')
  })

  it('choosing an F Tol makes the narrow call and hands the frame the snapshot it answers', async () => {
    const api = await import('../../../api')
    const after = { radio: { msk144FtolHz: 200 } } as never
    vi.mocked(api.setMsk144Ftol).mockResolvedValue(after)
    const onSnap = vi.fn()
    line('xl', { onSnap })
    onMsk()
    fireEvent.change(within(decode()).getByRole('combobox', { name: FTOL() }), { target: { value: '200' } })
    await act(async () => {})
    expect(api.setMsk144Ftol).toHaveBeenCalledWith(200)
    expect(onSnap).toHaveBeenCalledWith(after)
  })

  it('an F Tol the station refuses (an older Remote shack has no F Tol) is said, not silently snapped back', async () => {
    const api = await import('../../../api')
    const { subscribeToasts } = await import('../../../toast')
    vi.mocked(api.setMsk144Ftol).mockRejectedValue(new Error('unknown command: set_msk144_ftol'))
    let errors: string[] = []
    const off = subscribeToasts((all) => {
      errors = all.filter((x) => x.kind === 'error').map((x) => x.message)
    })
    const onSnap = vi.fn()
    line('xl', { onSnap })
    onMsk()
    fireEvent.change(within(decode()).getByRole('combobox', { name: FTOL() }), { target: { value: '200' } })
    await act(async () => {})
    off()
    expect(onSnap).not.toHaveBeenCalled()
    expect(errors).toEqual([`${t('operate.header.msk144Ftol.failed')}: unknown command: set_msk144_ftol`])
    expect((within(decode()).getByRole('combobox', { name: FTOL() }) as HTMLSelectElement).value, 'the value the station holds').toBe('50')
  })

  it('on MSK144 the Rx box is WSJT-X’s: 1400 to 1600 in steps of 10, and a typed value outside is held to the range', () => {
    const onTune = vi.fn()
    line('xl', { onTune })
    onMsk()
    const rx = within(decode()).getByRole('spinbutton', { name: RX() }) as HTMLInputElement
    expect([rx.min, rx.max, rx.step]).toEqual(['1400', '1600', '10'])
    fireEvent.focus(rx)
    fireEvent.change(rx, { target: { value: '1900' } })
    fireEvent.blur(rx)
    expect(onTune).toHaveBeenLastCalledWith(1600, 'rx')
    expect(rx.value).toBe('1600')
    fireEvent.focus(rx)
    fireEvent.change(rx, { target: { value: '900' } })
    fireEvent.blur(rx)
    expect(onTune).toHaveBeenLastCalledWith(1400, 'rx')
  })

  it('the row keeps its shape between FT8 and MSK144: one control in, one out', () => {
    line('xl')
    const shape = () => decode().querySelectorAll('button, select, input').length
    const n = shape()
    onMsk()
    expect(shape()).toBe(n)
  })

  it('folded into More ▾ (a narrow frame with no waterfall) the same F Tol is a row of the menu', async () => {
    line('md', {}, new Set(['radioLine']), false)
    onMsk(100)
    fireEvent.pointerDown(screen.getByRole('button', { name: t('radioLine.more.label') }), { button: 0, ctrlKey: false })
    const menu = await screen.findByRole('menu')
    const ftol = within(menu).getByRole('combobox', { name: FTOL() }) as HTMLSelectElement
    expect(ftol.value).toBe('100')
    expect(within(menu).queryByRole('spinbutton', { name: TX() })).toBeNull()
  })
})

describe('on MSK144 at md, where the waterfall would hold the decode tools, they stand in More ▾ (the Fast Graph has no title bar)', () => {
  const DECODE_NAME = () => t('radioLine.decodeTools.aria')
  it('on FT8 at md with a waterfall they are not in More ▾; on MSK144 they are, F Tol with them', async () => {
    line('md', {}, ON_BOARD, true)
    fireEvent.pointerDown(lineEl().querySelector<HTMLElement>('.rl-more')!, { button: 0, ctrlKey: false })
    let menu = await screen.findByRole('menu')
    expect(within(menu).queryByRole('group', { name: DECODE_NAME() }), 'FT8: the waterfall’s title bar has them').toBeNull()
    cleanup()
    resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
    line('md', {}, ON_BOARD, true)
    act(() => publishFtSlices({ ...FULL_FT, waterfall: { ...FULL_FT.waterfall, tier: 'MSK144' } }))
    fireEvent.pointerDown(lineEl().querySelector<HTMLElement>('.rl-more')!, { button: 0, ctrlKey: false })
    menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('group', { name: DECODE_NAME() })).toBeTruthy()
    expect(within(menu).getByRole('combobox', { name: t('operate.header.msk144Ftol.aria') })).toBeTruthy()
  })
})

describe('JT65’s and Q65’s own controls: Submode, F Tol and Sync, in More ▾', () => {
  type Eme = NonNullable<typeof FULL_FT.radio.emeDecode>
  const on = (tier: 'JT65' | 'Q65' | 'FT8', emeDecode?: Eme) =>
    publishFtSlices({ ...FULL_FT, waterfall: { ...FULL_FT.waterfall, tier }, radio: { ...FULL_FT.radio, emeDecode } })
  const JT65: Eme = { submode: 1, ftolHz: 50, sync: 0 }
  const more = () => document.querySelector<HTMLElement>('.radio-line .rl-more')
  const openMore = async () => {
    fireEvent.pointerDown(more()!, { button: 0, ctrlKey: false })
    await screen.findByRole('menu')
  }
  const box = (name: string) => screen.queryByRole('combobox', { name }) as HTMLSelectElement | null
  const names = (mode: string) => [t('radioLine.eme.submode.aria', { mode }), t('radioLine.eme.ftol.aria', { mode }), t('radioLine.eme.sync.aria')]
  const values = (el: HTMLSelectElement | null) => [...el!.options].map((o) => o.textContent)

  it.each(BOARD_TIERS.map((b) => [b]))('at %s they stand in More on JT65, and are nowhere on FT8', async (tier) => {
    on('JT65', JT65)
    const { unmount } = line(tier)
    await openMore()
    for (const n of names('JT65')) expect(box(n), n).not.toBeNull()
    unmount()
    on('FT8')
    line(tier)
    if (more()) await openMore()
    for (const n of [...names('JT65'), ...names('Q65')]) expect(box(n), n).toBeNull()
  })

  it('JT65 has submodes A to C, WSJT-X’s F Tol values and Sync -1 to 10; Q65 has A to E and no Sync', async () => {
    on('JT65', JT65)
    const { unmount } = line('xl')
    await openMore()
    const [sub, ftol, sync] = names('JT65').map(box)
    expect(values(sub)).toEqual(['A', 'B', 'C'])
    expect(values(ftol)).toEqual(['1', '2', '5', '10', '20', '50', '100', '150', '200', '250', '300', '350', '400', '450', '500', '600', '700', '800', '900', '1000'])
    expect(values(sync)).toEqual(['-1', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
    expect([sub!.value, ftol!.value, sync!.value]).toEqual(['1', '50', '0'])
    unmount()
    on('Q65', { submode: 3, ftolHz: 100 })
    line('xl')
    await openMore()
    expect(values(box(names('Q65')[0]))).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(box(names('Q65')[1])!.value).toBe('100')
    expect(box(names('Q65')[2])).toBeNull()
  })

  it('each makes its own narrow call for the mode in use and hands the frame the snapshot it answers', async () => {
    const snap = { answered: true } as never
    const calls = { sub: vi.mocked(api.setEmeSubmode).mockResolvedValue(snap), ftol: vi.mocked(api.setEmeFtol).mockResolvedValue(snap), sync: vi.mocked(api.setJt65Sync).mockResolvedValue(snap) }
    const onSnap = vi.fn()
    on('JT65', JT65)
    line('md', { onSnap })
    await openMore()
    const [sub, ftol, sync] = names('JT65')
    for (const [name, value] of [[sub, '2'], [ftol, '200'], [sync, '-1']]) {
      fireEvent.change(box(name)!, { target: { value } })
      await act(async () => {})
    }
    expect(calls.sub.mock.calls).toEqual([['JT65', 2]])
    expect(calls.ftol.mock.calls).toEqual([['JT65', 200]])
    expect(calls.sync.mock.calls).toEqual([[-1]])
    expect(onSnap.mock.calls).toEqual([[snap], [snap], [snap]])
  })

  it('at xl More comes and goes with the mode after the spring, so nothing on the line’s left moves', () => {
    on('JT65', JT65)
    const { container } = line('xl')
    const kids = [...container.querySelector('.rl-row')!.children]
    const at = (c: string) => kids.findIndex((k) => k.classList.contains(c))
    expect(at('rl-more')).toBe(at('rl-spring') + 1)
    expect(at('rl-band')).toBe(0)
  })
})
