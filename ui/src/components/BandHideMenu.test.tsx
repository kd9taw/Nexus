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
import { getHiddenBands, setHiddenBandsMirror, setRigBand } from '../features/myBands'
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

  it('offers every band, all ticked as it ships', () => {
    render(<SettingsMyBands />)
    const group = screen.getByRole('group', { name: t('settings.station.myBands.label') })
    const chips = within(group).getAllByRole('button')
    expect(chips.map((c) => c.textContent)).toEqual([...BAND_LABELS])
    expect(chips.every((c) => c.getAttribute('aria-pressed') === 'true')).toBe(true)
    expect((screen.getByRole('button', { name: t('myBands.menu.showAll') }) as HTMLButtonElement).disabled).toBe(true)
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
