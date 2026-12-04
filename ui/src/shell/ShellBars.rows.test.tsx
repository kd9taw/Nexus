// @vitest-environment jsdom
//
// THE SHELL'S FORMAT CONTRACT: two flat bars, each in a fixed order.
//   the global bar   brand · call · areas · status lane · TX lamp · dial · CAT · NOW · mode badge · UTC
//   the second row   the area's sections · the screen's tools · the transmit buttons (last, where drawn)
// Light/Dark live in Settings \u25b8 Appearance; the row keeps only the FIELD quick toggle, which
// must exist on every screen with a row (outdoors is when Settings cannot be read).
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChromeBars as TopBar } from './chrome.testkit'
import type { RadioStatus } from '../types'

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

function renderBar(over: Record<string, unknown> = {}) {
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
      onOpenGuide={noop}
      field={false}
      onFieldChange={noop}
      {...over}
    />,
  )
}

describe('the shell’s two bars', () => {
  const order = (el: Element) => [...el.children].map((c) => c.className.split(' ')[0])

  it('the global bar: one flat header in the fixed order, the lamp, CAT and the clock always in it', () => {
    const { container } = renderBar()
    const bar = container.querySelector('header.shell-bar')!
    expect(order(bar)).toEqual(['shell-brand', 'mycall', 'shell-areas', 'shell-opslot', 'status-lane', 'txrx-indicator', 'shell-dial', 'shell-cat', 'shell-now', 'mode-current', 'utc-clock', 'shell-layout'])
    // And over a cockpit, the same bar: only what the dial is changes (text, not the control).
    cleanup()
    const cockpit = renderBar({ view: 'cw' }).container.querySelector('header.shell-bar')!
    expect(order(cockpit)).toEqual(order(bar))
    expect(cockpit.querySelector('.shell-dial .freq-control')).toBeNull()
    expect(cockpit.querySelector('.shell-dial-text')!.textContent).toContain('14.074')
  })

  it('the second row off the cockpits: sections, tools, then the four transmit buttons LAST', () => {
    const { container } = renderBar({ view: 'logbook' })
    const row = container.querySelector('.shell-row')!
    expect(order(row)).toEqual(['shell-row-label', 'shell-sections', 'shell-tools', 'op-controls'])
    expect([...row.querySelectorAll('.op-controls > button')].map((b) => b.textContent)).toEqual(['TX Off', 'Tune', 'Stop TX', 'Hold Tx'])
    // What the top bar drew here is kept in the tools: the mode tier as its one menu button, the Tx
    // cycle, and the slot timing in the top bar's order, in front of the RX level.
    expect([...row.querySelector('.shell-tools')!.children].map((c) => c.className.split(' ')[0]).slice(-4)).toEqual(['slot-clock', 'timesync', 'dt-readout', 'rx-level'])
    expect(row.querySelectorAll('.shell-tools > .tier-toggle:not(.tx-period) > .tier-btn')).toHaveLength(1)
    expect(row.querySelectorAll('.shell-tools > .tx-period > .tier-btn')).toHaveLength(3)
  })

  it('where nothing is measurable the row is not fitted: the slot timing stays in the line at md and up', () => {
    // jsdom lays nothing out. A fit taken from its zero widths would fold the timing behind its button
    // in every test and in the control census, which would then read a button no window draws there.
    document.documentElement.dataset.viewport = 'lg'
    try {
      const { container } = renderBar({ view: 'logbook' })
      const row = container.querySelector('.shell-row') as HTMLElement
      expect(row.dataset.fit).toBe('0')
      expect(row.querySelector('.shell-timing-btn')).toBeNull()
      expect(row.querySelector('.shell-tools > .slot-clock')).not.toBeNull()
    } finally {
      delete document.documentElement.dataset.viewport
    }
  })

  it('the second row on Tempo: the mode tier, the Tx cycle and slot timing ride the tools; no transmit buttons (the cockpit has its own)', () => {
    const { container } = renderBar({ view: 'chat' })
    const row = container.querySelector('.shell-row')!
    expect(order(row)).toEqual(['shell-row-label', 'shell-sections', 'shell-tools'])
    const tools = [...row.querySelector('.shell-tools')!.children].map((c) => c.className)
    const iPills = tools.findIndex((c) => c.includes('tier-toggle') && !c.includes('tx-period'))
    const iTx = tools.findIndex((c) => c.includes('tx-period'))
    expect(iPills, 'the mode tier').toBeGreaterThanOrEqual(0)
    expect(iTx, 'the Tx cycle after it').toBeGreaterThan(iPills)
    for (const cls of ['slot-clock', 'timesync', 'dt-readout', 'rx-level']) expect(tools.some((c) => c.includes(cls)), cls).toBe(true)
  })

  // #603: 1.25.1 drew FT a large countdown in the top bar; the redesign left only the strip's small "next Ns", and
  // operators lost it. The row draws it again on FT, beside the clock check, as on every other screen with slot timing.
  it('the second row on FT: no mode tier, no Tx cycle (its radio line and strip carry them); the countdown, the clock check, DT and the level stay', () => {
    const { container } = renderBar({ view: 'operate', radio: { ...radio, nextSlotMs: 7300 } })
    const row = container.querySelector('.shell-row')!
    const tools = [...row.querySelector('.shell-tools')!.children].map((c) => c.className)
    expect(tools.some((c) => c.includes('tier-toggle')), 'a tier or cycle group in FT’s row').toBe(false)
    for (const cls of ['slot-clock', 'timesync', 'dt-readout', 'rx-level']) expect(tools.some((c) => c.includes(cls)), cls).toBe(true)
    expect(row.querySelector('.slot-clock .slot-count')?.textContent, 'the countdown in FT’s row').toBe('7.3s')
  })

  it('Conditions has the bar and no second row', () => {
    const { container } = renderBar({ view: 'connect' })
    expect(container.querySelector('header.shell-bar')).not.toBeNull()
    expect(container.querySelector('.shell-row')).toBeNull()
  })

  it('Light/Dark are OUT of the bar; Field remains', () => {
    renderBar()
    expect(screen.queryByRole('button', { name: 'Light' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dark' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Field' })).toBeTruthy()
  })

  it('CW/Phone (no digital chrome): Field is still one tap away', () => {
    const { container } = renderBar({ hideDigitalChrome: true, hideTxControls: true })
    expect(container.querySelector('.tier-toggle')).toBeNull()
    expect(screen.getByRole('button', { name: 'Field' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Help' })).toBeTruthy()
  })

  it('the Field chip is absent only when the host does not wire it', () => {
    renderBar({ field: undefined, onFieldChange: undefined })
    expect(screen.queryByRole('button', { name: 'Field' })).toBeNull()
  })
})
