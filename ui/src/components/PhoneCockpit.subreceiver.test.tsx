// @vitest-environment jsdom
//
// THE PHONE COCKPIT AND A SECOND RECEIVER (dual-receiver programme, the cockpit stage).
//
// ⛔ A RADIO WITH ONE RECEIVER IS DRAWN EXACTLY AS IT WAS. That is pinned here by a GOLDEN — the
// whole rendered cockpit, byte for byte, captured from the tree BEFORE the Sub strip existed —
// never by a regex over the output, which passes whatever else changed. Every single-receiver
// shape the snapshot can carry must render that same document: no `receivers` at all (a
// station older than the field), and each of the three reasons a Sub is not offered (UNKNOWN,
// ABSENT, and a second receiver this build does not offer).
//
// ⚠️ jsdom NEVER LAYS OUT. The golden pins structure, text and attributes; geometry is the
// browser harness's job.
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PhoneCockpit } from './PhoneCockpit'
import type { AppSnapshot, ReceiversStatus, ReceiverStatus } from '../types'
import { readSubReceiver, setAfGain, setSettings, setSubLevel } from '../api'

vi.mock('../api', async original => {
  const actual = await original<Record<string, unknown>>()
  // `getMeters` answers the meter bus's own resting reading: the live meter poll is a timer, and
  // an `{}` answer landing (or not) before the golden is read would make the document depend on
  // how loaded the box is.
  const reads: Record<string, unknown> = {
    getLicensedBandPlan: [],
    getBandPlan: [],
    getCatCwUnprovenRigModels: [],
    getMeters: { rxLevel: 0, smeterDb: null, cwToneHz: null },
  }
  return Object.fromEntries(Object.entries(actual).map(([name, value]) => [name,
    typeof value === 'function' ? vi.fn(async () => structuredClone(reads[name] ?? {})) : value]))
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div data-testid="vk-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

/** An IC-7610's worth of Main readings, so every receive and transmit row is really drawn. */
const RIG = {
  dialMhz: 14.2,
  band: '20m',
  sideband: 'USB',
  catOk: true,
  rigMode: 'USB',
  transmitting: false,
  txEnabled: false,
  txAllowed: true,
  slot: 0,
  nextSlotMs: 0,
  filterWidthHz: 2400,
  attStepsDb: [6, 12, 18],
  attDb: 0,
  preampStepsDb: [1, 2],
  preampDb: 0,
  monitorGain: 0.4,
  rfGain: 1,
  afGain: 0.5,
  squelch: 0,
  micGain: 0.5,
  nrLevel: 0.3,
  notchFreqHz: 1500,
  ifShiftHz: 0,
  ifShiftRange: { minHz: -1200, maxHz: 1200, stepHz: 20 },
  contour: { on: false, freqHz: 1000, levelDb: 0, freqRange: { min: 10, max: 3200, step: 1 }, levelRange: { min: -40, max: 20, step: 1 } },
  compLevel: 0.35,
  agc: 'fast',
  nb: false,
  nr: false,
  notch: false,
  manualNotch: false,
  comp: true,
  vox: false,
}

const MAIN: ReceiverStatus = { id: 'main', stages: { frontEnd: 'own', dsp: 'own', audio: 'own' }, dialMhz: 14.2 }

/** The snapshot with `receivers` exactly as given — `undefined` leaves the key off altogether,
 *  the shape a station older than the field sends. NO default: omitting it is a choice. */
function snapWith(receivers: ReceiversStatus | undefined): AppSnapshot {
  const radio: Record<string, unknown> = { ...RIG }
  if (receivers !== undefined) radio.receivers = receivers
  return {
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    radio,
    link: {},
    qso: {},
    stations: [],
    conversations: [],
  } as unknown as AppSnapshot
}

/** The rendered cockpit, with React's generated ids (`:r3:`) made position-independent — they
 *  count useId calls across the whole file, so they differ between renders of the same tree. */
function cockpitHtml(receivers: ReceiversStatus | undefined): string {
  const { container } = render(<PhoneCockpit snap={snapWith(receivers)} theme="dark" />)
  const html = container.innerHTML.replace(/:r[0-9a-z]+:/g, ':rID:')
  cleanup()
  return html
}

const GOLDEN = resolve(process.cwd(), 'src/components/__fixtures__/PhoneCockpit.single-receiver.golden.html')

describe('⛔ a radio with ONE receiver is drawn exactly as it was', () => {
  it('the cockpit matches the golden captured before the Sub strip existed', () => {
    expect(cockpitHtml(undefined)).toBe(readFileSync(GOLDEN, 'utf8'))
  })

  it('every single-receiver shape of the snapshot draws that same document', () => {
    const golden = readFileSync(GOLDEN, 'utf8')
    for (const subCapability of ['unknown', 'absent', 'present'] as const) {
      expect(cockpitHtml({ main: MAIN, sub: null, subCapability, subCommandable: null }), subCapability).toBe(golden)
    }
  })

  // Regenerate ONLY from a tree whose single-receiver cockpit is known good — it DEFINES the
  // baseline: `NEXUS_REGEN_GOLDEN=1 vitest run src/components/PhoneCockpit.subreceiver.test.tsx`.
  it.skipIf(!process.env.NEXUS_REGEN_GOLDEN)('regenerate the golden', () => {
    writeFileSync(GOLDEN, cockpitHtml(undefined))
  })
})

// ── THE SUB STRIP — a confirmed dual receiver ──────────────────────────────────────────────
//
// Where it sits is the conservative additive choice (the dual-receiver ruling D9 names no host
// for the Sub): inside Phone's own RECEIVER pane, below Main's chain, drawn only when the
// snapshot offers a Sub. A new component, not a widened shared one — no meter or scope host
// changes (`SMeter`, `TxMeters`, `PhoneScope` are untouched).

/** The IC-7610's Sub by the vendor table: its own front end and AF, no documented DSP. */
const SUB_7610: ReceiverStatus = { id: 'sub', stages: { frontEnd: 'own', dsp: 'unknown', audio: 'own' } }
/** The IC-9700's Sub: its own front end; neither DSP nor AF documented per receiver. */
const SUB_9700: ReceiverStatus = { id: 'sub', stages: { frontEnd: 'own', dsp: 'unknown', audio: 'unknown' } }

/** A dual-receiver snapshot. `subCommandable` is REQUIRED — the route is under test in half
 *  of these, and a defaulted one would quietly make every case the routed one. */
const dual = (sub: ReceiverStatus, subCommandable: boolean | null): ReceiversStatus => ({
  main: MAIN,
  sub,
  subCapability: 'present',
  subCommandable,
})

function mountDual(receivers: ReceiversStatus, over: Record<string, unknown> = {}) {
  const snap = snapWith(receivers)
  Object.assign(snap.radio, over)
  return render(<PhoneCockpit snap={snap} theme="dark" />)
}

const subStrip = () => document.querySelector('[data-receiver="sub"]')
const subRows = () => [...(subStrip()?.querySelectorAll('[data-chain]') ?? [])].map((e) => e.getAttribute('data-chain'))
/** Main's chain rows — the receiver pane's, less the Sub strip's. */
const mainRxRows = () =>
  [...document.querySelectorAll('[data-pane="receiver"] [data-chain]')]
    .filter((e) => !e.closest('[data-receiver="sub"]'))
    .map((e) => e.getAttribute('data-chain'))

const mockSetSubLevel = setSubLevel as unknown as ReturnType<typeof vi.fn>
const mockSetAfGain = setAfGain as unknown as ReturnType<typeof vi.fn>
beforeEach(() => {
  mockSetSubLevel.mockClear()
  mockSetAfGain.mockClear()
})

describe('a confirmed dual receiver gets a Sub strip — and only one', () => {
  it('on a route that names the Sub: the strip, in the RECEIVER pane, RF · AF · SQL in signal order', () => {
    mountDual(dual(SUB_7610, true))
    expect(subStrip(), 'no Sub strip').not.toBeNull()
    expect(subStrip()!.closest('[data-pane]')?.getAttribute('data-pane')).toBe('receiver')
    expect(subRows()).toEqual(['RF', 'AF', 'SQL'])
    // Main's chain is Main's, whole and in its own order — the Sub strip is additive.
    expect(mainRxRows()).toEqual(['BW', 'SHIFT', 'ATT', 'PRE', 'RF', 'NB', 'NR', 'NRLVL', 'ANF', 'MN', 'NOTCHF', 'CONTOUR', 'AGC', 'AF', 'SQL'])
  })

  it('⭐ D7: the IC-9700’s Sub offers RF alone, and names AF · SQL NOT CONFIRMED — never "not on this radio"', () => {
    mountDual(dual(SUB_9700, true))
    expect(subRows()).toEqual(['RF'])
    expect(subStrip()!.textContent).toContain('Not confirmed for the sub receiver: AF · SQL')
    expect(document.body.textContent, 'the Sub’s unknowns must not read as the radio lacking them').not.toMatch(/Not (controlled from Nexus )?on this radio/)
  })

  it('⛔ a Sub Nexus cannot command gets NO row — the cockpit is the single-receiver golden, byte for byte', () => {
    // Operator ruling (2026-09-23, "Hide it"): an FTDX101, TS-990S, IC-9100, IC-910H or FTDX5000
    // on the Hamlib path — or an Icom run through Hamlib — shows no Sub row at all, and nothing
    // on its screen changes. The route not yet reported (the first moment after a connect) is
    // the same: no row until the radio loop says the Sub can be reached.
    const golden = readFileSync(GOLDEN, 'utf8')
    for (const subCommandable of [false, null] as const) {
      const html = cockpitHtml(dual(SUB_7610, subCommandable))
      expect(html, `subCommandable=${subCommandable}`).toBe(golden)
    }
  })

  it('no CAT: the Sub rows stay, dead', () => {
    mountDual(dual(SUB_7610, true), { catOk: false })
    const inputs = [...subStrip()!.querySelectorAll('input[type="range"]')] as HTMLInputElement[]
    expect(inputs.length).toBe(3)
    for (const i of inputs) expect(i.disabled, i.getAttribute('aria-label') ?? '').toBe(true)
  })

  it('⭐ A SUB CONTROL COMMANDS THE SUB, AND NEVER MAIN — and Main’s own control still commands Main', () => {
    mountDual(dual(SUB_7610, true))
    fireEvent.change(screen.getByLabelText('Sub receiver AF gain'), { target: { value: '40' } })
    expect(mockSetSubLevel).toHaveBeenCalledWith('af', 0.4)
    expect(mockSetAfGain, 'the Sub’s AF reached Main’s setter').not.toHaveBeenCalled()
    // CONTROL: Main's AF slider, same pane, same plate — Main's setter, not the Sub's.
    mockSetSubLevel.mockClear()
    fireEvent.change(screen.getByLabelText('AF gain'), { target: { value: '30' } })
    expect(mockSetAfGain).toHaveBeenCalledWith(0.3)
    expect(mockSetSubLevel, 'Main’s AF reached the Sub').not.toHaveBeenCalled()
  })

  it('a refusal at the desktop says the Sub level was not set, naming the control', async () => {
    const { pushToast } = await import('../toast')
    vi.mocked(pushToast).mockClear()
    mountDual(dual(SUB_7610, true))
    mockSetSubLevel.mockRejectedValueOnce('this connection cannot reach the sub receiver')
    fireEvent.change(screen.getByLabelText('Sub receiver AF gain'), { target: { value: '40' } })
    await vi.waitFor(() => expect(pushToast).toHaveBeenCalled())
    expect(vi.mocked(pushToast).mock.calls).toEqual([['Nexus could not set the sub receiver’s AF.', 'error']])
  })

  it('the slider shows what the radio ACCEPTED; a level never set reads as unknown, not zero', () => {
    mountDual(dual({ ...SUB_7610, afGain: 0.25 }, true))
    const row = (id: string) => subStrip()!.querySelector(`[data-chain="${id}"]`)!
    expect(row('AF').textContent).toContain('25%')
    expect(row('RF').textContent).toContain('—')
    expect(row('RF').textContent).not.toContain('%')
  })

  it('the Sub’s dial where the engine knows it, and "not read" where it does not', () => {
    mountDual(dual({ ...SUB_9700, dialMhz: 145.965, band: '2m', sideband: 'LSB' }, true))
    expect(subStrip()!.textContent).toContain('145.9650')
    expect(subStrip()!.textContent).toContain('2m')
    expect(subStrip()!.textContent).toContain('LSB')
    cleanup()
    mountDual(dual(SUB_9700, true))
    expect(subStrip()!.textContent).not.toContain('145.9650')
    expect(subStrip()!.querySelector('[data-sub-dial]')?.textContent).toBe('—')
  })

  it('MAIN labels Main’s chain exactly while a SUB row is shown', () => {
    mountDual(dual(SUB_7610, true))
    const mainChain = document.querySelector('[data-pane="receiver"] .ph-chain:not(.ph-subrx)')!
    const plate = mainChain.querySelector('[data-receiver-plate="main"]')
    expect(plate, 'no MAIN plate on Main’s chain beside a SUB row').not.toBeNull()
    expect(plate!.textContent).toBe('MAIN')
    expect(mainChain.firstElementChild, 'MAIN heads the chain').toBe(plate)
    expect(document.querySelectorAll('[data-receiver-plate="main"]').length, 'one MAIN plate').toBe(1)
    // …and with no SUB row there is no MAIN plate: the golden cases above prove the whole
    // document; this is the direct statement.
    cleanup()
    mountDual(dual(SUB_7610, false))
    expect(document.querySelector('[data-receiver-plate="main"]')).toBeNull()
  })
})

// ── THE SUB READ BACK — what the radio reports about its Sub ────────────────────────────────
describe('the Sub as the radio reports it', () => {
  const mockRead = readSubReceiver as unknown as ReturnType<typeof vi.fn>
  beforeEach(() => mockRead.mockClear())

  it('an IC-7610 read live: its dial, band, mode and S reading, no Read button, no "not read back" note', () => {
    mountDual({
      ...dual({ ...SUB_7610, dialMhz: 7.1, band: '40m', rigMode: 'LSB', smeterDb: -18, afGain: 0.2 }, true),
      subReadRoute: 'live',
      subReadPending: false,
    })
    const strip = subStrip()!
    expect(strip.querySelector('[data-sub-dial]')?.textContent).toBe('7.10000')
    expect(strip.textContent).toContain('40m')
    expect(strip.textContent).toContain('LSB')
    expect(strip.querySelector('[data-sub-smeter]')?.textContent).toBe('S6')
    expect(strip.querySelector('[data-sub-read]'), 'a live Sub needs no Read').toBeNull()
    expect(strip.textContent).not.toContain('does not report')
    expect(strip.querySelector('[data-chain="AF"]')!.textContent).toContain('20%')
  })

  it('⭐ an IC-9700 read on request: a Read button that asks the station, and says how it is read', () => {
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false })
    const strip = subStrip()!
    expect(strip.querySelector('[data-sub-dial]')?.getAttribute('title')).toBe('Not read from the radio yet.')
    expect(strip.textContent).toContain('every few seconds while the dial is still')
    const read = strip.querySelector('[data-sub-read]') as HTMLButtonElement
    expect(read.textContent).toBe('Read')
    expect(read.disabled).toBe(false)
    fireEvent.click(read)
    expect(mockRead).toHaveBeenCalledTimes(1)
    expect(mockSetSubLevel, 'Read sets nothing').not.toHaveBeenCalled()
  })

  it('Read waits while a read is pending, and with no CAT', () => {
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: true })
    expect((subStrip()!.querySelector('[data-sub-read]') as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false }, { catOk: false })
    expect((subStrip()!.querySelector('[data-sub-read]') as HTMLButtonElement).disabled).toBe(true)
  })

  it('a refused Read says so', async () => {
    const { pushToast } = await import('../toast')
    vi.mocked(pushToast).mockClear()
    mockRead.mockRejectedValueOnce('this connection cannot read the sub receiver')
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false })
    fireEvent.click(subStrip()!.querySelector('[data-sub-read]')!)
    await vi.waitFor(() => expect(pushToast).toHaveBeenCalled())
    expect(vi.mocked(pushToast).mock.calls).toEqual([['Nexus could not read the sub receiver.', 'error']])
  })
})

// ── "READ THE SUB RECEIVER" — the operator's choice on the row (ruling 2026-12-01) ─────────────
describe('the Sub read choice on the SUB row', () => {
  const mockRead = readSubReceiver as unknown as ReturnType<typeof vi.fn>
  const mockSave = setSettings as unknown as ReturnType<typeof vi.fn>
  beforeEach(() => {
    mockRead.mockClear()
    mockSave.mockClear()
  })
  const choice = () => subStrip()!.querySelector('[data-sub-read-mode]') as HTMLSelectElement | null

  it('⭐ On request only: Read reads, the row says it reads only on Read, and the choice shows it', () => {
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false, subReadMode: 'onRequest' })
    const strip = subStrip()!
    expect(choice()?.value).toBe('onRequest')
    expect(choice()?.getAttribute('aria-label')).toBe('Read the sub receiver')
    expect(strip.textContent).toContain('Read from the radio only when you press Read.')
    expect(strip.textContent).not.toContain('every few seconds')
    fireEvent.click(strip.querySelector('[data-sub-read]')!)
    expect(mockRead).toHaveBeenCalledTimes(1)
  })

  it('Slowly says the slow read, as before the choice', () => {
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false, subReadMode: 'slowly' })
    expect(choice()?.value).toBe('slowly')
    expect(subStrip()!.textContent).toContain('every few seconds while the dial is still')
    expect(subStrip()!.querySelector('[data-sub-read]')).not.toBeNull()
  })

  it('⭐ Off: no Read, a line saying nothing is read and how to turn it on', () => {
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false, subReadMode: 'off' })
    const strip = subStrip()!
    expect(strip.querySelector('[data-sub-read]'), 'nothing to press').toBeNull()
    expect(choice()?.value).toBe('off')
    const note = strip.querySelector('[data-sub-read-off]')
    expect(note?.textContent).toContain('reading it is Off')
    expect(note?.textContent).toContain('Settings ▸ Radio ▸ More radio settings')
    expect(strip.querySelector('[data-sub-dial]')?.getAttribute('title')).toBe('Reading the sub receiver is off.')
    // An IC-7610 read live shows the same, with no Read either way.
    cleanup()
    mountDual({ ...dual(SUB_7610, true), subReadRoute: 'live', subReadPending: false, subReadMode: 'off' })
    expect(subStrip()!.querySelector('[data-sub-read-off]')).not.toBeNull()
    expect(subStrip()!.querySelector('[data-sub-read]')).toBeNull()
  })

  it('a choice on the row saves that one setting over the station’s, and changes nothing else', async () => {
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false, subReadMode: 'onRequest' })
    fireEvent.change(choice()!, { target: { value: 'off' } })
    await vi.waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
    expect(mockSave.mock.calls[0][0]).toEqual({ subReadMode: 'off' })
    expect(mockRead, 'a choice reads nothing').not.toHaveBeenCalled()
    expect(mockSetSubLevel, 'a choice sets nothing on the radio').not.toHaveBeenCalled()
  })

  it('no choice where nothing reads the Sub, or from a station older than it', () => {
    mountDual(dual(SUB_7610, true))
    expect(choice()).toBeNull()
    cleanup()
    mountDual({ ...dual(SUB_9700, true), subReadRoute: 'onRequest', subReadPending: false })
    expect(choice()).toBeNull()
  })
})

describe('a Sub read back on a path that cannot command it (the TS-990S on Hamlib)', () => {
  it('shows the Sub’s dial, mode and S reading, and no control', () => {
    mountDual({
      ...dual({ ...SUB_7610, dialMhz: 14.2, band: '20m', rigMode: 'USB', smeterDb: 12 }, false),
      subReadRoute: 'live',
    })
    const strip = subStrip()!
    expect(strip.querySelector('[data-sub-dial]')?.textContent).toBe('14.20000')
    expect(strip.querySelector('[data-sub-smeter]')?.textContent).toBe('S9+12')
    expect(subRows(), 'no Sub control without a Sub-named write').toEqual([])
    expect(strip.querySelector('[data-sub-read]')).toBeNull()
  })
})
