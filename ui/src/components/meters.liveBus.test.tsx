// @vitest-environment jsdom
//
// THE NEEDLES AND BARS READ THE LIVE METER BUS (2026-12-17: an operator found the analog needles slow
// beside other software's). Every needle and bar but the scope's S-meter waited for the 300 ms snapshot
// poll on top of the radio's own read interval; they now read `get_meters` (the 100 ms bus) through
// `useLiveRadio` / `useLiveSmeterDb`, inside the meter component.
//
// Pinned here:
//   · a reading on the bus reaches the needle, the bars and the TX panel with no new snapshot;
//   · the transmit meters ride the bus while keyed;
//   · where the bus does not answer, or carries no transmit meters (an older station), the meters read
//     the snapshot exactly as before;
//   · a hidden keep-alive host's meters take no bus readings (`LiveMetersActive`);
//   · a bus reading renders the meter and NOTHING around it (renders counted).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { Profiler, useEffect, useState } from 'react'
import type { MeterReadout, RadioStatus, TxMeterReadout } from '../types'

vi.mock('../api', () => ({ getMeters: vi.fn() }))
import { getMeters } from '../api'
import { LiveMetersActive } from './LiveMeters'
import { TxMeters } from './TxMeters'
import { SMeterRow } from './SMeter'
import { MeterBarsWidget, MeterNeedleWidget } from '../features/widgets/radio/RadioWidgets'
import { publishRadio } from '../features/selfFed/radio'

const mocked = vi.mocked(getMeters)

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const NO_TX: TxMeterReadout = { swr: null, alc: null, alcZone: null, poW: null, poDerived: false, compDb: null }

/** A readout as the backend sends it. */
const readout = (smeterDb: number | null, tx: Partial<TxMeterReadout> | undefined = {}): MeterReadout => ({
  rxLevel: 0,
  smeterDb,
  cwToneHz: null,
  ...(tx === undefined ? {} : { tx: { ...NO_TX, ...tx } }),
})

/** A snapshot's radio: receiving at S5 (`-24` dB rel S9), or keyed with no transmit reading yet. */
function radio(keyed: boolean, over: Partial<RadioStatus> = {}): RadioStatus {
  return {
    dialMhz: 14.2,
    band: '20m',
    catOk: true,
    sideband: 'USB',
    rigMode: 'USB',
    operatingMode: 'phone',
    transmitting: false,
    txBusyReason: null,
    rigKeyed: keyed,
    txEnabled: true,
    smeterDb: keyed ? null : -24,
    txSwr: null,
    txAlc: null,
    txPoW: null,
    txCompDb: null,
    ratedWatts: 100,
    rfPower: 0.5,
    swrScaleVerified: true,
    ...over,
  } as unknown as RadioStatus
}

const needleName = () => document.querySelector('svg[role="img"]')?.getAttribute('aria-label') ?? ''
/** A TX panel row's value, found by its printed label (PO, SWR, ALC, COMP). */
const txValue = (label: string) =>
  [...document.querySelectorAll('.ph-txmeter')]
    .find((r) => r.querySelector('.ph-txmeter-label')?.textContent === label)
    ?.querySelector('.ph-txmeter-value')?.textContent ?? null
const barValue = (key: string) => document.querySelector(`.rw-bar-row[data-meter="${key}"] .rw-bar-value`)?.textContent ?? null

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
  mocked.mockReset()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  publishRadio(undefined)
  vi.useRealTimers()
})

describe('a reading on the bus reaches the meter without a snapshot', () => {
  it('the needle face: the S-meter', async () => {
    mocked.mockResolvedValue(readout(10))
    publishRadio(radio(false))
    render(<MeterNeedleWidget instance="n" />)
    expect(needleName()).toContain('S5')
    await advance(100)
    // No snapshot was published since: the needle moved on the bus's reading alone.
    expect(needleName()).toContain('S9+10')
  })

  it('the needle face: Po while keyed', async () => {
    mocked.mockResolvedValue(readout(null, { poW: 50 }))
    publishRadio(radio(true))
    render(<MeterNeedleWidget instance="n" />)
    await advance(100)
    expect(needleName()).toMatch(/50\s*W/)
  })

  it('the bar stack: S, then every transmit meter while keyed', async () => {
    mocked.mockResolvedValue(readout(4))
    publishRadio(radio(false))
    render(<MeterBarsWidget instance="b" />)
    await advance(100)
    expect(barValue('s')).toBe('S9+4')
    publishRadio(radio(true))
    mocked.mockResolvedValue(readout(null, { poW: 40, swr: 1.4, alc: 0.3, compDb: 6 }))
    await advance(100)
    expect(barValue('po')).toMatch(/40/)
    expect(barValue('swr')).toMatch(/1\.4/)
    expect(barValue('comp')).toMatch(/6/)
  })

  it('the S-meter row', async () => {
    mocked.mockResolvedValue(readout(-6))
    render(<SMeterRow radio={radio(false)} />)
    expect(document.querySelector('.smeter-row-value')!.textContent).toBe('S5')
    await advance(100)
    expect(document.querySelector('.smeter-row-value')!.textContent).toBe('S8')
  })

  it('the TX meters panel (bars, and the needles, which draw from the same rows)', async () => {
    mocked.mockResolvedValue(readout(null, { poW: 50, swr: 1.3, alc: 0.4 }))
    render(<TxMeters radio={radio(true)} pinned />)
    await advance(100)
    expect(txValue('PO')).toMatch(/50/)
    expect(txValue('SWR')).toMatch(/1\.3/)
  })
})

describe('where the bus has nothing to say, the snapshot', () => {
  it('a station that sends no transmit meters: the TX panel reads the snapshot', async () => {
    mocked.mockResolvedValue(readout(null, undefined))
    render(<TxMeters radio={radio(true, { txPoW: 30 })} pinned />)
    await advance(300)
    expect(txValue('PO')).toMatch(/30/)
  })

  it('a bus that does not answer: the needle reads the snapshot', async () => {
    mocked.mockRejectedValue(new Error('no meter command here'))
    publishRadio(radio(false))
    render(<MeterNeedleWidget instance="n" />)
    await advance(1000)
    expect(needleName()).toContain('S5')
  })

  it('a hidden keep-alive host: no poll at all, and the snapshot', async () => {
    mocked.mockResolvedValue(readout(null, { poW: 99 }))
    render(
      <LiveMetersActive.Provider value={false}>
        <TxMeters radio={radio(true, { txPoW: 30 })} pinned />
      </LiveMetersActive.Provider>,
    )
    await advance(500)
    expect(mocked).not.toHaveBeenCalled()
    expect(txValue('PO')).toMatch(/30/)
  })
})

describe('a bus reading renders the meter and nothing around it', () => {
  it('ten polls of moving transmit readings: the TX panel draws each, its host draws none', async () => {
    let po = 10
    mocked.mockImplementation(async () => readout(null, { poW: po }))
    const commits = { host: 0, meter: 0 }
    function Host() {
      // The snapshot's radio, held as a cockpit holds it: it changes only on a snapshot.
      const [r] = useState(() => radio(true))
      useEffect(() => {
        commits.host++
      })
      return (
        <Profiler id="tx" onRender={() => commits.meter++}>
          <TxMeters radio={r} pinned />
        </Profiler>
      )
    }
    render(<Host />)
    await advance(100)
    const before = { ...commits }
    const seen = new Set<string | null>()
    for (let i = 0; i < 10; i++) {
      po += 5
      await advance(100) // one poll per act(), so a render per poll is not collapsed into one
      seen.add(txValue('PO'))
    }
    // Every moving reading was drawn, one meter render each: 10 a second at the bus's cadence…
    expect(seen.size).toBe(10)
    expect(commits.meter - before.meter).toBe(10)
    // …and the host, which holds the snapshot's radio, did not render once for them.
    expect(commits.host).toBe(before.host)
  })

  it('the RX level churning on the bus renders no transmit meter', async () => {
    let level = 0.1
    mocked.mockImplementation(async () => ({ ...readout(null, { poW: 25 }), rxLevel: (level += 0.1) % 1 }))
    // The panel's own commits, counted by a Profiler round it (its parent never renders again).
    const commits = { n: 0 }
    render(
      <Profiler id="tx" onRender={() => commits.n++}>
        <TxMeters radio={radio(true)} pinned />
      </Profiler>,
    )
    // One poll per act(): an act() collapses every update inside it into one commit, which would
    // hide a render per poll. Settled past React's one extra render after a first state change (its
    // eager bail-out needs a fiber with no update pending), which is not a reading.
    for (let i = 0; i < 5; i++) await advance(100)
    const settled = commits.n
    for (let i = 0; i < 10; i++) await advance(100)
    expect(commits.n).toBe(settled)
  })

  it('the S-meter moving on the bus while receiving renders no transmit meter (it draws no S)', async () => {
    let s = -30
    mocked.mockImplementation(async () => readout((s += 3), {}))
    const commits = { n: 0 }
    render(
      <Profiler id="tx" onRender={() => commits.n++}>
        <TxMeters radio={radio(false)} pinned />
      </Profiler>,
    )
    // Settled as above, then ten polls each carrying a new S-meter reading.
    for (let i = 0; i < 5; i++) await advance(100)
    const settled = commits.n
    for (let i = 0; i < 10; i++) await advance(100)
    expect(mocked.mock.calls.length).toBeGreaterThanOrEqual(15)
    expect(commits.n).toBe(settled)
  })
})
