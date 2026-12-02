// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChromeBars as TopBar } from './chrome.testkit'
import type { RadioStatus } from '../types'

vi.mock('../api', () => ({
  appVersion: vi.fn(() => Promise.resolve('0.17.12')),
}))

function radio(over: Partial<RadioStatus>): RadioStatus {
  return {
    dialMhz: 14.074,
    band: '20m',
    sideband: 'USB',
    slot: 0,
    source: 'native',
    sourceLabel: 'Native',
    nextSlotMs: 5000,
    rxOffsetHz: 1500,
    txOffsetHz: 1500,
    txLevel: 0.5,
    rxLevel: 0.3,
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
    ...over,
  } as unknown as RadioStatus
}

function renderBar(r: RadioStatus) {
  const noop = () => {}
  return render(
    <TopBar
      mycall="KD9TAW"
      mygrid="EN61"
      radio={r}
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
    />,
  )
}

afterEach(cleanup)

describe('TopBar mode readout', () => {
  // The USB/FM toggle wrote settings.sideband, which the CAT layer stopped reading in
  // 0aad08f8 — clicking it could not command the rig, and the retune it armed re-asserted
  // the section's policy mode, yanking a hand-set FM rig into USB/USB-D. It is gone.
  it('renders no mode toggle — it could not command the rig', () => {
    const { container } = renderBar(radio({}))
    expect(container.querySelectorAll('.freq-mode-btn')).toHaveLength(0)
    expect(screen.queryByRole('group', { name: 'Phone mode' })).toBeNull()
  })

  it('flags the rig sitting in a different mode than Nexus believes', () => {
    renderBar(radio({ sideband: 'USB', rigMode: 'FM', rigConfirmed: true }))
    expect(screen.getByText('rig: FM')).toBeTruthy()
  })

  it('stays quiet when the rig agrees', () => {
    renderBar(radio({ sideband: 'USB', rigMode: 'USB', rigConfirmed: true }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  // PKTUSB/USB-D is USB with the rear jack live — the same sideband, and what Nexus
  // deliberately commands for FT8/FT4. Flagging it outside a cockpit would cry wolf on
  // every digital QSO.
  it('treats the data variants as the same sideband family', () => {
    renderBar(radio({ sideband: 'USB', rigMode: 'PKTUSB', rigConfirmed: true }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  // …and FM has a data variant too, since Nexus started commanding PKTFM for an SSTV image on
  // an FM channel. A Hamlib backend reports an FTDX10 in DATA-FM as PKTFM, so without this the
  // bar cried wolf for the length of every picture.
  it('treats FM-D / PKTFM as the FM family', () => {
    renderBar(radio({ sideband: 'FM', rigMode: 'PKTFM', rigConfirmed: true }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
    cleanup()
    renderBar(radio({ sideband: 'FM', rigMode: 'FM-D', rigConfirmed: true }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  it('…and still flags a rig that is genuinely on the wrong side of an FM channel', () => {
    // The negative half: collapsing the family must not collapse everything. A rig left in
    // USB-D while Nexus believes FM is the reported bug, not a naming variant.
    renderBar(radio({ sideband: 'FM', rigMode: 'PKTUSB', rigConfirmed: true }))
    expect(screen.getByText('rig: PKTUSB')).toBeTruthy()
  })

  it('stays quiet when no CAT read has confirmed the mode', () => {
    renderBar(radio({ sideband: 'USB', rigMode: 'FM', rigConfirmed: false }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  // ⭐ CW-R IS A MISMATCH AGAINST CW — this is the guard for the line removed on 2026-09-11
  // (`modeFamily` used to answer `if (m === 'CWR') return 'CW'`).
  //
  // THE COLLAPSE IS WHY THE IC-7300 REPORT HAD TO COME FROM THE RADIO'S FRONT PANEL. Nexus was
  // commanding CWR below 10 MHz under the old band-aware ruling, the rig obediently showed CW-R,
  // and this bar said the two were the same mode — so nothing in Nexus ever mentioned it. The
  // maintainer likewise never saw the same rule putting their own rig in CW-U above 10 MHz.
  //
  // It is NOT the data-variant case two tests up. PKTUSB-vs-USB is one emission under two vendor
  // names; CW-vs-CW-R is a real difference in what the rig is doing — the operator hears the
  // opposite pitch swing tuning past a signal — and it is exactly what `Settings::cw_reverse`
  // now selects, so the bar must show it.
  it('flags a rig sitting in CW-R while Nexus believes plain CW', () => {
    renderBar(radio({ sideband: 'CW', rigMode: 'CWR', rigConfirmed: true }))
    expect(screen.getByText('rig: CWR')).toBeTruthy()
  })

  // The other direction, which is the `cw_reverse` ON case: the operator asked for reverse CW
  // and the rig is in plain CW — the mode ladder's CWR→CW fallback landing on a rig that has no
  // CWR at all (SmartSDR, PowerSDR, Thetis). Honest, and worth showing for the same reason.
  it('flags a rig sitting in plain CW while Nexus believes CW-R', () => {
    renderBar(radio({ sideband: 'CWR', rigMode: 'CW', rigConfirmed: true }))
    expect(screen.getByText('rig: CW')).toBeTruthy()
  })

  // THE NEGATIVE HALF, so the guard is not just "everything CW flags": agreement is still quiet,
  // on both settings. Without this the two assertions above would pass on a `modeFamily` that
  // had been broken to return the raw string for every input.
  it('stays quiet when the rig agrees about CW, reverse or not', () => {
    renderBar(radio({ sideband: 'CW', rigMode: 'CW', rigConfirmed: true }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
    cleanup()
    renderBar(radio({ sideband: 'CWR', rigMode: 'CWR', rigConfirmed: true }))
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })
})

// #593: on the CW screen the bar printed the PHONE sideband (USB/LSB) beside the dial and flagged
// the rig's correct CW as "rig: CW" in red. The CW screen's mode is what the CW section commands:
// the rig's CW (CW-R with reverse CW on) for the keyers the rig keys itself, and the data side,
// LSB below 10 MHz, for the soundcard keyer, which keys a tone through the rig's DATA mode.
describe('the CW screen’s mode readout (#593)', () => {
  function renderCw(over: Partial<RadioStatus>, cwReverse = false) {
    return render(<TopBar view="cw" cwReverse={cwReverse} radio={radio({ dialMhz: 14.03, band: '20m', sideband: 'USB', rigConfirmed: true, ...over })} />)
  }
  const dialMode = (c: HTMLElement) => c.querySelector('.shell-dial-mode')?.textContent

  it('says CW, not the phone sideband, and the rig in CW is no mismatch', () => {
    const { container } = renderCw({ rigMode: 'CW', cwKeyer: 'cat' })
    expect(dialMode(container)).toBe('CW')
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  it('a rig that names its normal CW CW-U agrees with CW', () => {
    const { container } = renderCw({ rigMode: 'CW-U', cwKeyer: 'cat' })
    expect(dialMode(container)).toBe('CW')
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  it('with reverse CW on it says CW-R, and a rig in CW-R (or CWR) agrees', () => {
    const { container } = renderCw({ rigMode: 'CW-R', cwKeyer: 'winkeyer' }, true)
    expect(dialMode(container)).toBe('CW-R')
    expect(screen.queryByText(/^rig:/)).toBeNull()
    cleanup()
    renderCw({ rigMode: 'CWR', cwKeyer: 'serial' }, true)
    expect(screen.queryByText(/^rig:/)).toBeNull()
  })

  it('still flags a real mismatch: the rig in CW-R with reverse CW off, or in USB', () => {
    renderCw({ rigMode: 'CW-R', cwKeyer: 'cat' })
    expect(screen.getByText('rig: CW-R')).toBeTruthy()
    cleanup()
    renderCw({ rigMode: 'CW', cwKeyer: 'cat' }, true)
    expect(screen.getByText('rig: CW')).toBeTruthy()
    cleanup()
    renderCw({ rigMode: 'USB', cwKeyer: 'cat' })
    expect(screen.getByText('rig: USB')).toBeTruthy()
  })

  it('the soundcard keyer’s rig sits in the data side: LSB below 10 MHz, USB above, whatever the phone side', () => {
    const { container } = renderCw({ dialMhz: 7.03, band: '40m', sideband: 'LSB', rigMode: 'PKTLSB', cwKeyer: 'soundcard' })
    expect(dialMode(container)).toBe('LSB')
    expect(screen.queryByText(/^rig:/)).toBeNull()
    cleanup()
    // 60 m: phone is USB there, the soundcard keyer's side is still LSB (below 10 MHz).
    renderCw({ dialMhz: 5.3515, band: '60m', sideband: 'USB', rigMode: 'PKTLSB', cwKeyer: 'soundcard' })
    expect(screen.queryByText(/^rig:/)).toBeNull()
    cleanup()
    renderCw({ dialMhz: 14.03, rigMode: 'CW', cwKeyer: 'soundcard' })
    expect(screen.getByText('rig: CW')).toBeTruthy()
  })

  it('the Phone screen is unchanged: the rig in CW there is a mismatch against the sideband', () => {
    const { container } = render(<TopBar view="phone" radio={radio({ sideband: 'USB', rigMode: 'CW', rigConfirmed: true })} />)
    expect(dialMode(container) ?? 'USB').toBe('USB')
    expect(screen.getByText('rig: CW')).toBeTruthy()
  })
})
