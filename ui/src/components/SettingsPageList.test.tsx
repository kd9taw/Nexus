// @vitest-environment jsdom
//
// THE LIST OF PAGES: what folds, when, and what a shut fold still says. jsdom lays nothing out, so the heights are handed
// to it; that no row is scrolled away in a real window is the Settings probe's to hold.
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SettingsPageList } from './SettingsPageList'
import { StationHealthContext } from './StationHealth'
import { SETTINGS_TABS, type SettingsTabId } from '../settings/registry'
import type { StationHealth } from '../settings/stationHealth'

Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => {})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const HEALTH = { parts: [{ id: 'radio', light: 'good', claim: 'The radio answers' }, { id: 'sound', light: 'bad', claim: 'No sound arrives' }] } as unknown as StationHealth
function List({ start = 'home', waiting = {} }: { start?: SettingsTabId; waiting?: Partial<Record<SettingsTabId, number>> }) {
  const [page, setPage] = useState<SettingsTabId>(start)
  return (
    <StationHealthContext.Provider value={HEALTH}>
      <SettingsPageList pages={SETTINGS_TABS} page={page} onPick={setPage} waiting={waiting} />
    </StationHealthContext.Provider>
  )
}
const fold = (name: RegExp) => screen.queryByRole('button', { name })
const seen = () => screen.getAllByRole('tab').map((t) => t.textContent)
const open = () => screen.getAllByRole('tab', { selected: true }).map((t) => t.textContent)
/** The list's height and each row's, in px; what is drawn in it is as tall as its rows, its folds and its groups' words. */
const heights = (list: number, row: number, tall: Record<string, number> = {}) => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(list)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return [...this.querySelectorAll<HTMLElement>('.settings-tab, .settings-tabfold, .settings-tabgroup-label')]
      .filter((e) => !e.closest('[hidden]')).reduce((sum, e) => sum + (tall[e.dataset.page ?? ''] ?? row), 0)
  })
}

describe('the list of pages in Settings', () => {
  it('keeps Modes to one line that names its pages, and every other page in reach', () => {
    render(<List />)
    const modes = fold(/^Modes/)!
    expect(modes.getAttribute('aria-expanded')).toBe('false')
    for (const t of SETTINGS_TABS.filter((x) => x.group === 'modes')) expect(modes.textContent).toContain(t.label)
    expect(seen()).toEqual(SETTINGS_TABS.filter((x) => x.group !== 'modes').map((x) => x.label))
  })

  it('opens Modes on one of its pages and shuts it on leaving, but not when the operator opened it', () => {
    render(<List start="cw" />)
    expect(seen()).toContain('CW')
    fireEvent.click(screen.getByRole('tab', { name: 'You' }))
    expect(seen()).not.toContain('CW')
    fireEvent.click(fold(/^Modes/)!)
    fireEvent.click(screen.getByRole('tab', { name: 'CW' }))
    fireEvent.click(screen.getByRole('tab', { name: 'You' }))
    expect(seen()).toContain('CW')
  })

  it('walks every page by key, into a shut fold and out again, with the keyboard on the open page', () => {
    render(<List start="antenna" />)
    const press = (key: string) => fireEvent.keyDown(screen.getByRole('tab', { selected: true }), { key })
    for (const want of SETTINGS_TABS.slice(5)) {
      press('ArrowDown')
      expect(open()).toEqual([want.label])
      expect(document.activeElement).toBe(screen.getByRole('tab', { selected: true }))
    }
    press('Home')
    expect(open()).toEqual(['My station'])
  })

  it('folds the groups the operator is not in where the list is too tall, each naming its pages', () => {
    heights(548, 28)
    render(<List start="home" />)
    // With Modes shut, the rest fits.
    expect(fold(/^Log and network/)).toBeNull()
    fireEvent.click(fold(/^Modes/)!)
    expect(fold(/^Log and network.*Uploads and lookups/)!.getAttribute('aria-expanded')).toBe('false')
    expect(fold(/^Nexus.*Maps and waterfall/)!.getAttribute('aria-expanded')).toBe('false')
    // My station's pages never fold.
    expect(seen().slice(0, 5)).toEqual(SETTINGS_TABS.slice(0, 5).map((t) => t.label))
    fireEvent.click(fold(/^Modes/)!)
    expect(fold(/^Log and network/)).toBeNull()
  })

  it('counts a page name that takes two lines as the taller row it is', () => {
    // Every page but the modes, the line of Modes and three groups' words.
    const room = (SETTINGS_TABS.filter((x) => x.group !== 'modes').length + 4) * 28
    heights(room, 28)
    render(<List />)
    expect(fold(/^Log and network/)).toBeNull()
    cleanup(); vi.restoreAllMocks()
    heights(room, 28, { uploads: 42 })
    render(<List />)
    expect(fold(/^Log and network/)).not.toBeNull()
  })

  it('counts the words of the groups, and shows every page again once there is room', () => {
    // The rows alone would fit.
    heights((SETTINGS_TABS.length + 2) * 28, 28)
    render(<List start="cw" />)
    expect(fold(/^Log and network/)!.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(fold(/^Log and network/)!)
    fireEvent.click(fold(/^Log and network/)!)
    // Shut by hand while folded: with Modes shut there is room, and nothing stays hidden without a line to open it.
    fireEvent.click(fold(/^Modes/)!)
    expect(fold(/^Log and network/)).toBeNull()
    expect(seen()).toEqual(SETTINGS_TABS.filter((x) => x.group !== 'modes').map((x) => x.label))
  })

  it('folds nothing but Modes where there is room', () => {
    heights(860, 30)
    render(<List start="cw" />)
    expect(seen()).toHaveLength(23)
  })

  it("carries a part's light, and what waits on a page, also on the line of the fold that hides it", () => {
    render(<List waiting={{ radio: 2, js8: 1 }} />)
    // The radio's sound stands on its page: a silent input is not hidden behind an answering radio.
    const sound = screen.getByRole('tab', { name: 'Radio' })
    expect(sound.querySelector('.station-light')!.getAttribute('data-light')).toBe('bad')
    expect(sound.title).toContain('No sound arrives')
    expect(screen.getByRole('tab', { name: 'You' }).querySelector('.station-light')).toBeNull()
    expect(screen.getByRole('tab', { name: 'Radio' }).textContent).toBe('Radio● 2')
    expect(fold(/^Modes/)!.textContent).toContain('● 1')
    fireEvent.click(fold(/^Modes/)!)
    expect(screen.getByRole('tab', { name: 'JS8' }).textContent).toBe('JS8● 1')
    expect(fold(/^Modes/)!.textContent).not.toContain('●')
  })
})
