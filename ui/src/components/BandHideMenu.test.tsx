// @vitest-environment jsdom
//
// "MY BANDS" ON EVERY BAND SURFACE (#588): the band buttons, the band menu, the boards' band chips and
// the Settings ▸ Station row all read one hidden list (features/myBands) and write it one way.
//   · a hidden band leaves the band buttons and the band menu; the band the radio is on never does;
//   · a right-click, the Menu key, Shift+F10 or a long press on a band opens its menu and picks nothing;
//   · Hide writes the station's list and the band leaves at once; Show all bands brings every one back;
//   · the menu cannot hide the band the radio is on, and says why;
//   · licence dimming is untouched: a band outside the plan stays, dimmed, and is not "hidden";
//   · the Settings row ticks the same list, and saves on change.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { t } from '../i18n'

const api = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  getSettings: vi.fn(),
  setSettings: vi.fn(),
}))
vi.mock('../api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../api')>()
  return { ...real, getSettings: api.getSettings, setSettings: api.setSettings }
})

import { BandButtons, BAND_BUTTONS } from '../features/widgets/radio/BandButtons'
import { BandMenu } from './BandMenu'
import { BandFilterChips } from './BandFilterChips'
import { SettingsMyBands } from './SettingsMyBands'
import { BAND_LONG_PRESS_MS } from './BandHideMenu'
import { CHIP_BANDS, getHiddenBands, setAddedBandsMirror, setHiddenBandsMirror, setRigBand } from '../features/myBands'
import { BAND_LABELS } from '../band'
import type { BandCondition } from '../bandConditions'

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  // Radix Popper observes its elements with a ResizeObserver jsdom lacks.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
beforeEach(() => {
  localStorage.clear()
  setHiddenBandsMirror([])
  setAddedBandsMirror([])
  setRigBand('')
  api.current = { hiddenBands: [], licenseClass: 'general' }
  api.getSettings.mockReset().mockImplementation(async () => ({ ...api.current }))
  api.setSettings.mockReset().mockImplementation(async (s: Record<string, unknown>) => {
    api.current = s
    return {}
  })
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

const cond = (band: string): BandCondition => ({ state: 'unknown', word: 'unknown', color: null, title: band })
const cells = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('.rw-band')].map((c) => c.dataset.band)
const cell = (band: string) => document.querySelector<HTMLElement>(`.rw-band[data-band="${band}"]`)!
const hideItem = (band: string) => screen.findByRole('menuitem', { name: t('myBands.menu.hide', { band }) })
const showAllItem = () => screen.findByRole('menuitem', { name: t('myBands.menu.showAll') })
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })

describe('the band buttons and my bands', () => {
  it('a hidden band leaves the grid, in place; the rest keep their order', () => {
    setHiddenBandsMirror(['60m', '12m', '2m'])
    render(<BandButtons current="20m" condition={cond} onPick={() => {}} />)
    expect(cells()).toEqual(BAND_BUTTONS.filter((b) => !['60m', '12m', '2m'].includes(b)))
  })

  it('the band the radio is on always shows, whatever the list says', () => {
    setHiddenBandsMirror(['20m', '12m'])
    const { rerender } = render(<BandButtons current="20m" condition={cond} onPick={() => {}} />)
    expect(cells()).toContain('20m')
    expect(cells()).not.toContain('12m')
    expect(cell('20m').getAttribute('aria-current')).toBe('true')
    // The radio moves to 12 m: 12 m shows, and 20 m, still on the list, hides again.
    rerender(<BandButtons current="12m" condition={cond} onPick={() => {}} />)
    expect(cells()).toContain('12m')
    expect(cells()).not.toContain('20m')
  })

  it('a right-click opens the band’s menu and picks nothing; Hide writes the list and the band leaves', async () => {
    const pick = vi.fn()
    render(<BandButtons current="20m" condition={cond} onPick={pick} />)
    fireEvent.contextMenu(cell('12m'))
    fireEvent.click(await hideItem('12m'))
    await waitFor(() => expect(api.current.hiddenBands).toEqual(['12m']))
    expect(cells()).not.toContain('12m')
    expect(pick, 'opening the menu or choosing from it must not move the rig').not.toHaveBeenCalled()
    // Show all bands, from any band's menu, brings it back.
    fireEvent.contextMenu(cell('40m'))
    fireEvent.click(await showAllItem())
    await waitFor(() => expect(api.current.hiddenBands).toEqual([]))
    expect(cells()).toEqual([...BAND_BUTTONS])
    expect(pick).not.toHaveBeenCalled()
  })

  it('the keyboard opens it too: the Menu key and Shift+F10 on a band button', async () => {
    for (const key of [{ key: 'ContextMenu' }, { key: 'F10', shiftKey: true }]) {
      const pick = vi.fn()
      render(<BandButtons current="20m" condition={cond} onPick={pick} />)
      cell('15m').focus()
      fireEvent.keyDown(cell('15m'), key)
      expect(await hideItem('15m')).not.toBeNull()
      expect(pick).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('after Hide the keyboard lands on the band now standing in its place', async () => {
    render(<BandButtons current="20m" condition={cond} onPick={() => {}} />)
    cell('15m').focus()
    fireEvent.keyDown(cell('15m'), { key: 'ContextMenu' })
    fireEvent.click(await hideItem('15m'))
    await waitFor(() => expect(cells()).not.toContain('15m'))
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.band).toBe('12m'))
  })

  it('a long press on a touch screen opens it, and the click that ends the press does not pick the band', async () => {
    vi.useFakeTimers()
    const pick = vi.fn()
    render(<BandButtons current="20m" condition={cond} onPick={pick} />)
    fireEvent.pointerDown(cell('17m'), { pointerType: 'touch' })
    act(() => { vi.advanceTimersByTime(BAND_LONG_PRESS_MS + 10) })
    fireEvent.pointerUp(cell('17m'), { pointerType: 'touch' })
    fireEvent.click(cell('17m'))
    vi.useRealTimers()
    expect(await hideItem('17m')).not.toBeNull()
    expect(pick).not.toHaveBeenCalled()
    // CONTROL: a short tap is a pick, and opens nothing.
    cleanup()
    render(<BandButtons current="20m" condition={cond} onPick={pick} />)
    fireEvent.pointerDown(cell('17m'), { pointerType: 'touch' })
    fireEvent.pointerUp(cell('17m'), { pointerType: 'touch' })
    fireEvent.click(cell('17m'))
    expect(pick).toHaveBeenCalledWith('17m')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('the menu is named for its band, by the button it opens from (the stop-clearance fit finds the button that way)', async () => {
    render(<BandButtons current="20m" condition={cond} onPick={() => {}} />)
    fireEvent.contextMenu(cell('17m'))
    const menu = await screen.findByRole('menu', { name: t('myBands.menu.aria', { band: '17m' }) })
    const id = menu.getAttribute('aria-labelledby')
    expect(id && document.getElementById(id), 'the menu points at its button').toBeTruthy()
    expect(cell('17m').contains(document.getElementById(id!)), 'the button is in the band the menu is about').toBe(true)
  })

  it('the menu cannot hide the band the radio is on, and says why', async () => {
    setRigBand('20m')
    render(<BandButtons current="20m" condition={cond} onPick={() => {}} />)
    fireEvent.contextMenu(cell('20m'))
    const onIt = await screen.findByRole('menuitem', { name: t('myBands.menu.onIt', { band: '20m' }) })
    expect(onIt.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(onIt)
    await settle()
    expect(api.setSettings).not.toHaveBeenCalled()
    expect(cells()).toContain('20m')
  })

  it('licence dimming is untouched: a band outside the plan stays, dimmed, and can still be hidden by choice', async () => {
    render(<BandButtons current="20m" condition={cond} onPick={() => {}} canPick={(b) => b !== '60m'} />)
    const off = cell('60m')
    expect(off.tagName).toBe('SPAN')
    expect(off.hasAttribute('data-off')).toBe(true)
    expect(getHiddenBands(), 'not licensed is not hidden').toEqual([])
    fireEvent.contextMenu(off)
    fireEvent.click(await hideItem('60m'))
    await waitFor(() => expect(cells()).not.toContain('60m'))
  })

  it('a save that fails puts the band back', async () => {
    api.setSettings.mockRejectedValueOnce(new Error('disk full'))
    render(<BandButtons current="20m" condition={cond} onPick={() => {}} />)
    fireEvent.contextMenu(cell('12m'))
    fireEvent.click(await hideItem('12m'))
    await waitFor(() => expect(api.setSettings).toHaveBeenCalled())
    await waitFor(() => expect(cells()).toContain('12m'))
  })
})

describe('the band menu and my bands', () => {
  const items = ['40m', '20m', '15m', '10m'].map((band) => ({ value: band, label: band, conditionBand: band }))
  const rows = () => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'Band' }), { key: 'Enter' })
    return within(screen.getByRole('menu')).getAllByRole('menuitemradio').map((r) => r.querySelector('.band-menu-label')!.textContent)
  }
  const menu = (value: string | null) => (
    <BandMenu items={items} value={value} onPick={() => {}} triggerLabel={value ?? '—'} triggerClassName="x" ariaLabel="Band" />
  )

  it('leaves out a hidden band’s rows', () => {
    setHiddenBandsMirror(['15m', '10m'])
    render(menu('20m'))
    expect(rows()).toEqual(['40m', '20m'])
  })

  it('keeps the checked row and the radio’s band even when they are on the list', () => {
    setHiddenBandsMirror(['20m', '15m', '10m'])
    setRigBand('15m')
    render(menu('20m'))
    expect(rows()).toEqual(['40m', '20m', '15m'])
  })
})

describe('a board’s band chips and my bands', () => {
  const Row = ({ onToggle }: { onToggle: (b: string) => void }) => (
    <div role="group" aria-label="bands">
      <BandFilterChips counts={new Map([['20m', 3]])} keep={[]} chipClass="np-chip" active={() => false} onToggle={onToggle} />
    </div>
  )
  const chip = (band: string) => document.querySelector<HTMLElement>(`.np-chip[data-band="${band}"]`)

  it('a right-click on a chip hides its band without toggling the filter; a hidden band has no chip', async () => {
    const toggle = vi.fn()
    render(<Row onToggle={toggle} />)
    fireEvent.contextMenu(chip('10m')!)
    fireEvent.click(await hideItem('10m'))
    await waitFor(() => expect(chip('10m')).toBeNull())
    expect(api.current.hiddenBands).toEqual(['10m'])
    expect(toggle).not.toHaveBeenCalled()
    // CONTROL: a plain click still toggles.
    fireEvent.click(chip('20m')!)
    expect(toggle).toHaveBeenCalledWith('20m')
  })

  it('the Menu key on a chip opens the same menu', async () => {
    render(<Row onToggle={() => {}} />)
    chip('6m')!.focus()
    fireEvent.keyDown(chip('6m')!, { key: 'ContextMenu' })
    expect(await hideItem('6m')).not.toBeNull()
  })
})

describe('Settings ▸ Station ▸ My bands', () => {
  const band = (b: string) => screen.getByRole('button', { name: b })

  it('offers every band; 160 m to 6 m and 2 m are ticked as it ships, and no other', () => {
    render(<SettingsMyBands />)
    const group = screen.getByRole('group', { name: t('settings.station.myBands.label') })
    const chips = within(group).getAllByRole('button')
    expect(chips.map((c) => c.textContent)).toEqual([...BAND_LABELS])
    expect(chips.filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.textContent)).toEqual([...CHIP_BANDS])
    expect((screen.getByRole('button', { name: t('myBands.menu.showAll') }) as HTMLButtonElement).disabled).toBe(true)
  })

  // A band beyond the stock twelve made the grid a row taller, which grew the screen's head and put the feet of its
  // panes under the dock at 1366×768. Past twelve bands the grid is `data-capped`, held to the stock rows
  // (cockpit-panes.css); at twelve or fewer it wears nothing new, so the stock grid is drawn as it always was.
  it('past the stock twelve bands the grid is capped to the stock rows; at twelve it wears nothing new', async () => {
    render(
      <>
        <SettingsMyBands />
        <BandButtons current="" condition={cond} onPick={() => {}} />
      </>,
    )
    const grid = () => document.querySelector<HTMLElement>('.rw-bands')!
    const band = (b: string) => within(screen.getByRole('group', { name: t('settings.station.myBands.label') })).getByRole('button', { name: b })
    expect(cells()).toEqual([...BAND_BUTTONS])
    expect(grid().hasAttribute('data-capped')).toBe(false)
    expect(document.querySelectorAll('.rw-band[data-long]')).toHaveLength(0)
    fireEvent.click(band('70cm'))
    await waitFor(() => expect(cells()).toHaveLength(13))
    expect(grid().hasAttribute('data-capped')).toBe(true)
    // A face of four characters or more carries its length, and is sized to its cell (radio.css) so it stands inside
    // a cell six across at every text size.
    fireEvent.click(band('1.25cm'))
    await waitFor(() => expect(cells()).toHaveLength(14))
    expect([...document.querySelectorAll<HTMLElement>('.rw-band[data-long]')].map((c) => `${c.dataset.band} ${c.dataset.long}`)).toEqual(['70cm 4', '1.25cm 6'])
    fireEvent.click(band('70cm'))
    fireEvent.click(band('1.25cm'))
    await waitFor(() => expect(cells()).toHaveLength(12))
    expect(grid().hasAttribute('data-capped')).toBe(false)
  })

  // The operator's report: bands ticked here (70 cm, 23 cm…) never reached the band buttons, which drew a fixed
  // 160 m to 2 m. A tick is now the band's button and chip; the band menus list it whether or not it is ticked.
  it('ticking 1.25 m, 70 cm and 23 cm puts each on the band buttons and in the filter row; unticking takes it out', async () => {
    const items = ['2m', '70cm'].map((band) => ({ value: band, label: band, conditionBand: band }))
    render(
      <>
        <SettingsMyBands />
        <BandButtons current="" condition={cond} onPick={() => {}} />
        <BandFilterChips counts={new Map()} keep={[]} chipClass="np-chip" active={() => false} onToggle={() => {}} />
        <BandMenu items={items} value={null} onPick={() => {}} triggerLabel="—" triggerClassName="x" ariaLabel="Band" />
      </>,
    )
    const chips = () => [...document.querySelectorAll<HTMLElement>('.np-chip')].map((c) => c.dataset.band)
    // Settings' own chip for a band (the grid and the row have buttons named for it too).
    const band = (b: string) => within(screen.getByRole('group', { name: t('settings.station.myBands.label') })).getByRole('button', { name: b })
    expect(cells()).toEqual([...BAND_BUTTONS])
    for (const b of ['70cm', '23cm', '1.25m']) fireEvent.click(band(b))
    await waitFor(() => expect(api.current.addedBands).toEqual(['1.25m', '70cm', '23cm']))
    expect(api.current.hiddenBands).toEqual([])
    expect(cells()).toEqual([...BAND_BUTTONS, '1.25m', '70cm', '23cm'])
    expect(chips()).toEqual([...CHIP_BANDS, '1.25m', '70cm', '23cm'])
    expect(band('70cm').getAttribute('aria-pressed')).toBe('true')
    // A centimetre band's button keeps its unit: "70" alone would read as metres.
    expect(cell('70cm').querySelector('.rw-band-num')!.textContent).toBe('70cm')
    expect(cell('1.25m').querySelector('.rw-band-num')!.textContent).toBe('1.25')
    fireEvent.click(band('70cm'))
    await waitFor(() => expect(api.current.hiddenBands).toEqual(['70cm']))
    expect(api.current.addedBands).toEqual(['1.25m', '23cm'])
    expect(cells()).toEqual([...BAND_BUTTONS, '1.25m', '23cm'])
    expect(chips()).toEqual([...CHIP_BANDS, '1.25m', '23cm'])
    // Unticked, it leaves the band menu as well, as any unticked band does.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Band' }), { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual([expect.stringContaining('2m')])
  })

  it('a band beyond 2 m that was never ticked is still in the band menus', async () => {
    const items = ['2m', '70cm'].map((band) => ({ value: band, label: band, conditionBand: band }))
    render(<BandMenu items={items} value={null} onPick={() => {}} triggerLabel="—" triggerClassName="x" ariaLabel="Band" />)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Band' }), { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(2)
  })

  it('unticking a band saves at once; ticking it, or Show all bands, brings it back', async () => {
    render(<SettingsMyBands />)
    fireEvent.click(band('12m'))
    fireEvent.click(band('60m'))
    await waitFor(() => expect(api.current.hiddenBands).toEqual(['60m', '12m']))
    expect(band('12m').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(band('12m'))
    await waitFor(() => expect(api.current.hiddenBands).toEqual(['60m']))
    fireEvent.click(screen.getByRole('button', { name: t('myBands.menu.showAll') }))
    await waitFor(() => expect(api.current.hiddenBands).toEqual([]))
    expect(band('60m').getAttribute('aria-pressed')).toBe('true')
  })

  it('follows a band hidden from a band button’s menu while it is open', () => {
    render(<SettingsMyBands />)
    act(() => setHiddenBandsMirror(['10m']))
    expect(band('10m').getAttribute('aria-pressed')).toBe('false')
  })

  it('the band the radio is on cannot be unticked; one already on the list can be ticked back', () => {
    setRigBand('20m')
    setHiddenBandsMirror(['40m'])
    render(<SettingsMyBands />)
    expect((band('20m') as HTMLButtonElement).disabled).toBe(true)
    expect((band('40m') as HTMLButtonElement).disabled).toBe(false)
    cleanup()
    setHiddenBandsMirror(['20m'])
    render(<SettingsMyBands />)
    expect((band('20m') as HTMLButtonElement).disabled, 'listed before the radio came here: it can be ticked back').toBe(false)
  })

  it('read-only where the Station section is (a Remote browser)', () => {
    render(<SettingsMyBands readOnly />)
    expect((band('12m') as HTMLButtonElement).disabled).toBe(true)
  })
})

// NEVER LOCKED OUT (a review finding). With no CAT the radio's band is unknown, and every band could
// be hidden from the chips or the grid, leaving a grid of 0 cells, a chip row of 0 chips and an empty
// band menu with no way back in place. Now Hide refuses the last band a surface still shows; and a
// surface that is empty anyway (Settings hid every band it offers) says "All bands hidden" with a
// Show all bands button, by mouse and by keyboard.
describe('never locked out of the bands', () => {
  const allHidden = () => screen.queryByText(t('myBands.allHidden'))
  const showAllButton = () => screen.getByRole('button', { name: t('myBands.menu.showAll') }) as HTMLButtonElement

  it('Hide is refused for the last band the grid still shows, and says why', async () => {
    setHiddenBandsMirror(BAND_BUTTONS.filter((b) => b !== '12m'))
    render(<BandButtons current="" condition={cond} onPick={() => {}} />)
    expect(cells()).toEqual(['12m'])
    fireEvent.contextMenu(cell('12m'))
    const last = await screen.findByRole('menuitem', { name: t('myBands.menu.last', { band: '12m' }) })
    expect(last.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(last)
    await settle()
    expect(api.setSettings).not.toHaveBeenCalled()
    expect(cells()).toEqual(['12m'])
  })

  it('Hide is refused for the last chip a board’s row still shows', async () => {
    setHiddenBandsMirror(CHIP_BANDS.filter((b) => b !== '6m'))
    render(<BandFilterChips counts={new Map()} keep={[]} chipClass="np-chip" active={() => false} onToggle={() => {}} />)
    const six = document.querySelector<HTMLElement>('.np-chip[data-band="6m"]')!
    fireEvent.contextMenu(six)
    const last = await screen.findByRole('menuitem', { name: t('myBands.menu.last', { band: '6m' }) })
    expect(last.getAttribute('aria-disabled')).toBe('true')
  })

  it('a grid with every band hidden says so, and Show all bands brings them back', async () => {
    setHiddenBandsMirror([...BAND_BUTTONS])
    render(<BandButtons current="" condition={cond} onPick={() => {}} />)
    expect(cells()).toEqual([])
    expect(allHidden()).not.toBeNull()
    // A real, enabled, focusable <button>: Enter and Space press it as a click does.
    const button = showAllButton()
    expect(button.tagName).toBe('BUTTON')
    expect(button.disabled).toBe(false)
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    await waitFor(() => expect(api.current.hiddenBands).toEqual([]))
    expect(cells()).toEqual([...BAND_BUTTONS])
    expect(allHidden()).toBeNull()
  })

  it('a chip row with every band hidden says so, and Show all bands brings them back', async () => {
    setHiddenBandsMirror([...CHIP_BANDS])
    render(<BandFilterChips counts={new Map()} keep={[]} chipClass="np-chip" active={() => false} onToggle={() => {}} />)
    expect(document.querySelectorAll('.np-chip').length).toBe(0)
    expect(allHidden()).not.toBeNull()
    fireEvent.click(showAllButton())
    await waitFor(() => expect(document.querySelectorAll('.np-chip').length).toBe(CHIP_BANDS.length))
  })

  it('a band menu with every row hidden says so, and Show all bands is a menu item the keyboard can choose', async () => {
    const items = ['40m', '20m'].map((band) => ({ value: band, label: band, conditionBand: band }))
    setHiddenBandsMirror(['40m', '20m'])
    render(<BandMenu items={items} value={null} onPick={() => {}} triggerLabel="—" triggerClassName="x" ariaLabel="Band" />)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Band' }), { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).queryAllByRole('menuitemradio')).toEqual([])
    expect(within(menu).getByText(t('myBands.allHidden'))).not.toBeNull()
    const showAll = within(menu).getByRole('menuitem', { name: t('myBands.menu.showAll') })
    showAll.focus()
    fireEvent.keyDown(showAll, { key: 'Enter' })
    await waitFor(() => expect(api.current.hiddenBands).toEqual([]))
  })

  it('Settings: the last band still ticked cannot be unticked', () => {
    const last = '2m'
    setHiddenBandsMirror(CHIP_BANDS.filter((b) => b !== last))
    render(<SettingsMyBands />)
    const button = screen.getByRole('button', { name: last }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.title).toBe(t('myBands.menu.last', { band: last }))
  })
})
