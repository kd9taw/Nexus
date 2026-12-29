// @vitest-environment jsdom
//
// KEYED, AND NO POWER GOES OUT: SAID WHERE THE OPERATOR LOOKS. An IC-7300 from the factory takes its data audio from the
// ACC socket (DATA MOD), so FT8 over the USB cable keys it with no power. The station measures that after two seconds and
// said it only in the CAT chip's hover text. It is now a line in the transmit strip's note cell, on FT and on every
// digital screen, naming the radio's menu item where the station knows it, and it goes with the fact.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'

vi.mock('../api', () => ({ dismissTxAlarm: vi.fn(), requestWindowAttention: vi.fn(() => Promise.resolve()) }))

import { OperateQsoStrip } from './OperateQsoStrip'
import { DigitalStrip } from './DigitalStrip'
import type { QsoStatus, RadioStatus } from '../types'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const ICOM = 'No power out. On an Icom, set DATA MOD to USB (radio menu, Connectors).'
const ANY = 'No power out. Check the radio\'s transmit audio source and TX inhibit.'

const RADIO = { txEnabled: true, txAllowed: true, transmitting: true, tuning: false, holdTxFreq: false, atu: null, sideband: 'USB', rigMode: 'PKTUSB', rigConfirmed: true } as unknown as RadioStatus

const ft = (radio: Partial<RadioStatus>, extra: Partial<Parameters<typeof OperateQsoStrip>[0]> = {}) => (
  <OperateQsoStrip
    qso={{ running: false, state: 'Idle', dxcall: null, txNow: null } as unknown as QsoStatus}
    radio={{ ...RADIO, ...radio }}
    onSetMode={vi.fn()}
    onResend={vi.fn()}
    onFreetext={vi.fn()}
    onSetTxEnabled={vi.fn()}
    onSetTune={vi.fn()}
    onHaltTx={vi.fn()}
    {...extra}
  />
)
const digital = (radio: Partial<RadioStatus>, alarm = <div className="ch-txalarm" />) => (
  <DigitalStrip screen="psk" active radio={{ ...RADIO, ...radio }} onSetTxEnabled={vi.fn()} onTune={vi.fn()} onStopTx={vi.fn()} alarm={alarm} note={<>advice</>} />
)
const ftNote = () => document.querySelector('[data-note="nopower"] .ftstrip-note-words')
const digitalNote = () => document.querySelector('.dstrip-note > .dstrip-advice')

describe('an over that puts out no power says so in the strip', () => {
  it('on FT: the menu item on an Icom, the general words elsewhere, and nothing once it is over', () => {
    const { rerender } = render(ft({}))
    expect(ftNote(), 'nothing to say').toBeNull()
    rerender(ft({ noPowerOut: true, noPowerMenu: 'DATA MOD' }))
    expect(ftNote()?.textContent).toBe(ICOM)
    expect(ftNote()?.getAttribute('title')).toContain('ACC')
    expect(ftNote()?.closest('[data-level]')?.getAttribute('data-level')).toBe('caution')
    rerender(ft({ noPowerOut: true, noPowerMenu: 'DATA1 MOD' }))
    expect(ftNote()?.textContent).toContain('set DATA1 MOD to USB')
    rerender(ft({ noPowerOut: true }))
    expect(ftNote()?.textContent).toBe(ANY)
    rerender(ft({}))
    expect(ftNote(), 'power, or the over ended').toBeNull()
  })

  it('on every digital screen: ahead of the advisory, which is back when it goes', () => {
    const { rerender } = render(digital({ noPowerOut: true, noPowerMenu: 'DATA MOD' }))
    expect(digitalNote()?.textContent).toBe(ICOM)
    expect(digitalNote()?.getAttribute('title')).toContain('ACC')
    rerender(digital({ noPowerOut: true }))
    expect(digitalNote()?.textContent).toBe(ANY)
    rerender(digital({}))
    expect(digitalNote()?.textContent).toBe('advice')
  })

  it('short words where the cell cannot draw the line whole, never a part of it; all of it on hover', () => {
    // Nothing lays out here, so the boxes are given; the real ones are probe/ftline-probe.mjs's.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 60, bottom: 28, width: 60, height: 28 } as DOMRect)
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{ left: 0, top: 28, right: 50, bottom: 41, width: 50, height: 13 }] as unknown as DOMRectList)
    const drawn = (e: Element | null) => {
      const line = e!.cloneNode(true) as HTMLElement
      line.querySelectorAll('.sr-only').forEach((s) => s.remove())
      return line.textContent
    }
    render(<>{ft({ noPowerOut: true, noPowerMenu: 'DATA MOD' })}{digital({ noPowerOut: true, noPowerMenu: 'DATA MOD' })}</>)
    for (const e of [ftNote(), digitalNote()]) {
      expect(drawn(e)).toBe('No power: DATA MOD')
      expect(e!.getAttribute('title')).toContain('MENU ▸ SET ▸ Connectors')
    }
  })

  it('stands behind a transmitter alarm, and takes no control away', () => {
    render(ft({ noPowerOut: true, noPowerMenu: 'DATA MOD' }, { alarms: [{ id: 1, text: 'High SWR', radioId: 1, radioName: 'IC-7300', atMs: 0 }] }))
    expect(document.querySelector('.ftstrip-note')?.getAttribute('data-note')).toBe('alarm-1')
    for (const name of [/^stop tx$/i, /^tune$/i, /^tx on$/i]) {
      const b = [...document.querySelectorAll('button')].find((e) => name.test(e.getAttribute('aria-label') ?? e.textContent ?? ''))
      expect(b && !b.disabled, String(name)).toBeTruthy()
    }
  })
})
