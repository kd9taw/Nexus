// @vitest-environment jsdom
//
// THE GEAR: one button, first in the second row's screen tools, that opens Settings at this screen's
// own settings (settings/gear.ts says where). It is in the tools group, never the transmit cluster,
// it names where it goes, and it is not drawn on the Settings screen itself.
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { ChromeBars } from './chrome.testkit'

vi.setConfig({ testTimeout: 15_000 })
afterEach(cleanup)
beforeAll(() => {
  // Radix's menu measures and captures pointers; jsdom has neither.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})

describe('the gear in the second row', () => {
  it('opens the screen\'s own settings, following the FT tier', () => {
    const onOpenSettings = vi.fn()
    render(<ChromeBars view="operate" tier="Q65" onOpenSettings={onOpenSettings} />)
    const gear = screen.getByRole('button', { name: 'Weak-signal settings' })
    fireEvent.click(gear)
    expect(onOpenSettings).toHaveBeenCalledWith('q65')
  })

  it('opens Settings plainly on a screen with no settings of its own', () => {
    const onOpenSettings = vi.fn()
    render(<ChromeBars view="stats" onOpenSettings={onOpenSettings} />)
    const tools = screen.getByRole('group', { name: 'Screen tools' })
    fireEvent.click(within(tools).getByRole('button', { name: 'Settings' }))
    expect(onOpenSettings).toHaveBeenCalledWith('')
  })

  it('stands first in the screen tools, before Help, and never in the transmit cluster', () => {
    render(<ChromeBars view="logbook" onOpenSettings={() => {}} />)
    const gear = screen.getByRole('button', { name: 'Logbook settings' })
    const tools = gear.closest('.shell-tools')!
    expect(tools).not.toBeNull()
    expect(tools.firstElementChild).toBe(gear)
    expect(gear.closest('.op-controls, .shell-tx, [data-stop-control]')).toBeNull()
  })

  it('is a button on FT too while the row has room; it leaves for the Help menu only when FT\'s line is full', () => {
    // jsdom lays nothing out, so the row always has room here: the fold itself (ROW_FIT_FT) is held by
    // the shell probe in real Chrome, at 1366 px in every language.
    for (const view of ['operate', 'chat'] as const) {
      render(<ChromeBars view={view} onOpenSettings={() => {}} />)
      expect(document.querySelector('.shell-gear'), view).not.toBeNull()
      expect(document.querySelector('.shell-row')?.getAttribute('data-fit'), view).toBe('0')
      cleanup()
    }
  })

  it('is not drawn on the Settings screen', () => {
    render(<ChromeBars view="settings" onOpenSettings={() => {}} />)
    expect(document.querySelector('.shell-tools')).not.toBeNull()
    expect(document.querySelector('.shell-gear')).toBeNull()
  })
})
