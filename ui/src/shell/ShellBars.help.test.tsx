// @vitest-environment jsdom
//
// Help ▸ Getting started is the guide's only always-available entry point: it
// lives in the one top-bar group no cockpit hides. Wiring it is three lines, and
// all three are silently droppable — the menu item can lose its handler, or the
// group can be moved behind a `hideDigitalChrome`-style flag. This opens the
// real menu and asserts the item calls back.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { ChromeBars as TopBar } from './chrome.testkit'
import type { RadioStatus } from '../types'

// THE BUDGET (2026-10-09). The slowest case here, "opens the guide from the top bar", takes 0.26 s and 0.30 s on one
// core (two runs); a loaded full suite on this box has run cases up to 20 times slower than one core, past vitest's
// 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

beforeAll(() => {
  // Radix DropdownMenu measures and captures pointers; jsdom has neither.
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

afterEach(cleanup)

const radio = {
  dialMhz: 14.074,
  band: '20m',
  sideband: 'USB',
  rigMode: 'USB',
  rigConfirmed: true,
  nextSlotMs: 0,
  txEven: true,
  txCycleAuto: true,
  txEnabled: false,
  txAllowed: true,
  transmitting: false,
  tuning: false,
  qsoRecording: false,
  catOk: true,
  dtSec: 0,
  clockOffsetMs: 0,
} as unknown as RadioStatus

function renderBar(onOpenGuide: () => void, over: Record<string, unknown> = {}) {
  const noop = () => {}
  return render(
    <TopBar
      mycall="KD9TAW"
      mygrid="EN52xa"
      radio={radio}
      link={{ tier: 'FT8' } as never}
      bandPlan={[]}
      onSetFrequency={noop}
      onSetTxEnabled={noop}
      onSetTune={noop}
      onHaltTx={noop}
      onSetTxEven={noop}
      onSetTxCycleAuto={noop}
      onSetHoldTxFreq={noop}
      tier="FT8"
      onTierChange={noop}
      onOpenGuide={onOpenGuide}
      {...over}
    />,
  )
}

describe('Help ▸ Getting started', () => {
  it('opens the guide from the top bar', () => {
    const onOpenGuide = vi.fn()
    renderBar(onOpenGuide)
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Help' }),
      { button: 0, ctrlKey: false, pointerType: 'mouse' },
    )
    fireEvent.click(screen.getByText('Getting started'))
    expect(onOpenGuide).toHaveBeenCalledTimes(1)
  })

  it('Welcome is first in the menu, opens the welcome screen, and "What moved" is gone (its table is inside)', () => {
    const onOpenWelcome = vi.fn()
    const onOpenAbout = vi.fn()
    renderBar(vi.fn(), { onOpenWelcome, onOpenWalk: vi.fn(), onOpenAbout })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Help' }), { button: 0, ctrlKey: false, pointerType: 'mouse' })
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent)
    expect(items).toEqual(['Welcome', 'Getting started', 'Your first FT8 contact', 'About Nexus', 'Support Nexus…'])
    fireEvent.click(screen.getByText('Welcome'))
    expect(onOpenWelcome).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Help' }), { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.click(screen.getByRole('menuitem', { name: 'About Nexus' }))
    expect(onOpenAbout).toHaveBeenCalledTimes(1)
  })

  it('survives every chrome-hiding flag a cockpit sets', () => {
    const onOpenGuide = vi.fn()
    renderBar(onOpenGuide, {
      hideTxControls: true,
      hideFrequencyControl: true,
      hideDigitalChrome: true,
    })
    expect(screen.getByRole('button', { name: 'Help' })).toBeTruthy()
  })
})
