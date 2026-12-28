// @vitest-environment jsdom
//
// LOGGING A CONTACT FROM THE SATELLITES SECTION.
//
// Operator, 0.27.3, after a clean pass with the manual rotor: "the problem came
// when I tried to log someone, as I dont have a spot to log within the
// satellites section to log my sat qso's. Lets not reinvent anything, logging
// sections exist in the phone area, can we drop that in?"
//
// Three claims are pinned here:
//
//  1. The section renders the SHARED `LogEntry` — the same component the Phone
//     and CW cockpits use — not a second log panel. A copy is exactly the thing
//     the operator asked us not to build.
//  2. It sits in the one `.sats-side` scroller, hard against the Doppler
//     readout and AHEAD of the transponder cards and the globe, because an
//     operator turning a rotator by hand has seconds between overs and will not
//     scroll a column past two full-height graphics to reach a form. Asserted
//     as DOCUMENT ORDER, which is his scroll order.
//  3. What reaches `logQso` is an ORDINARY CONTACT. No `propMode`, no
//     `satName`, nothing derived from the bird — satellite tagging is not done
//     yet, and a QSO record is permanent. Asserting on the RECORD, never on
//     what the panel displays: the display is not what LoTW reads.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, waitFor, within } from '@testing-library/react'
import { SatellitesView } from './SatellitesView'
import type { AppSnapshot, LoggedQso, SatDetail, SatTrackStatus, SatTransponderHeld } from '../types'

// THE BUDGET (2026-10-09). The slowest case here, "takes the GRID the station passed you, and it reaches…", takes
// 0.26 s and 0.23 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than
// one core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => ({
  // The section's own surface.
  getSatellites: vi.fn(() => Promise.resolve(null)),
  getSatPassNeeds: vi.fn(() => Promise.resolve([])),
  getSatDetail: vi.fn(),
  getSettings: vi.fn(),
  setSettings: vi.fn(() => Promise.resolve({} as never)),
  setPegLock: vi.fn(() => Promise.resolve()),
  confirmSatUplink: vi.fn(() => Promise.resolve()),
  setSatTransponder: vi.fn(() => Promise.resolve()),
  getSatTransponder: vi.fn((): Promise<SatTransponderHeld | null> => Promise.resolve(null)),
  startSatTrack: vi.fn(() => Promise.resolve(null)),
  stopSatTrack: vi.fn(() => Promise.resolve()),
  getSatTrackStatus: vi.fn((): Promise<SatTrackStatus | null> => Promise.resolve(null)),
  fetchTlesNow: vi.fn(() => Promise.resolve(null)),
  // LogEntry's surface (it renders REAL here — it is half the thing under test).
  fdLogManual: vi.fn(async () => ({})),
  // The contest half, live since the section was wired to Field Day. A
  // `vi.mock` factory does not fall through to the real module, so every export
  // LogEntry imports has to stand here or the first render throws.
  contestLogManual: vi.fn(async () => ({})),
  contestLogSatellite: vi.fn(async () => ({})),
  contestWorking: vi.fn(async () => ({})),
  contestEntryReset: vi.fn(async () => ({})),
  contestPlace: vi.fn(async () => ({})),
  contestIMoved: vi.fn(async () => ({})),
  logQso: vi.fn(async () => ({})),
  lookupPark: vi.fn(async () => null),
  lookupParkLive: vi.fn(async () => null),
  qrzLookup: vi.fn(async () => null),
  resolveEntity: vi.fn(async () => null),
  searchParks: vi.fn(async () => []),
  setCwPeerInfo: vi.fn(async () => {}),
  setLogFormGrid: vi.fn(async () => {}),
}))
vi.mock('../api', () => api)
vi.mock('./MapView', () => ({ MapView: () => null }))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: async <T,>(action: () => Promise<T>) => action(),
}))

const NOW = Math.floor(Date.now() / 1000)
const AOS = NOW - 300
const LOS = NOW + 300

/** RS-44's card, mid-pass: a linear bird with a beacon and a transponder. */
const detail = (over: Partial<SatDetail> = {}): SatDetail =>
  ({
    name: 'RS-44',
    norad: 44909,
    status: 'alive',
    transmitters: [
      { description: 'CW beacon', alive: true, kind: 'Transmitter', invert: false },
      {
        description: 'SSB/CW linear transponder',
        alive: true,
        kind: 'Transponder',
        invert: true,
        downlinkMode: 'USB',
        uplinkMode: 'LSB',
      },
    ],
    dataFetchedAt: 1_760_000_000,
    pass: {
      name: 'RS-44',
      aosUnix: AOS,
      losUnix: LOS,
      maxElDeg: 62,
      aosAzDeg: 100,
      losAzDeg: 260,
      status: 'alive',
    },
    passTrack: [
      [AOS, 100, 0],
      [NOW, 180, 62],
      [LOS, 260, 0],
    ],
    ...over,
  }) as unknown as SatDetail

const status = (over: Partial<SatTrackStatus> = {}): SatTrackStatus =>
  ({
    name: 'RS-44',
    state: 'tracking',
    mode: 'rotor+doppler',
    dopplerDownlink: true,
    dopplerUplink: true,
    uplinkOffer: 'none',
    uplinkOfferMap: null,
    uplinkRadio: 'IC-9700',
    uplinkRadioId: 1,
    azDeg: 141,
    elDeg: 46,
    aosAzDeg: 100,
    maxElDeg: 45,
    satAzDeg: 143,
    satElDeg: 47,
    rangeKm: 812,
    rangeRateKmS: -5.42,
    downlinkHz: 435_643_320,
    uplinkHz: 145_962_680,
    downlinkShiftHz: -2310,
    uplinkShiftHz: 770,
    transponder: 'SSB/CW linear transponder',
    transponderIndex: 1,
    inverting: true,
    offsetHz: 3200,
    halfWidthHz: 12_500,
    elementAgeDays: 1.2,
    elementEpochUnix: 1_785_442_400,
    aosUnix: AOS,
    losUnix: LOS,
    ...over,
  }) as SatTrackStatus

const held = (): SatTransponderHeld =>
  ({
    name: 'RS-44',
    index: 1,
    description: 'SSB/CW linear transponder',
    binding: null,
  }) as SatTransponderHeld

/** The rig on the DOWNLINK — 70 cm USB, which is what the operator's dial reads
 *  while the engine corrects RS-44's downlink. `top` sets snapshot-level fields
 *  (the Field Day status, the active tier); `over` sets radio ones. */
const snap = (over: Record<string, unknown> = {}, top: Record<string, unknown> = {}): AppSnapshot =>
  ({
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    hunt: null,
    fieldDay: null,
    link: { tier: 'TempoFast' },
    radio: {
      dialMhz: 435.64332,
      band: '70cm',
      rigMode: 'USB',
      sideband: 'USB',
      catOk: true,
      transmitting: false,
      txEnabled: true,
      txAllowed: true,
      ...over,
    },
    ...top,
  }) as unknown as AppSnapshot

/** Field Day running, the way `snap.fieldDay` arrives from the engine. */
const fieldDay = () => ({
  composing: [
    { key: 'CLASS', raw: '1D' },
    { key: 'SECTION', raw: 'IL', domain: 'fd_sections' },
  ],
  running: true,
  state: 'running',
  qsoCount: 4,
  sections: 2,
  points: 8,
  log: [],
})

const settings = (over: Record<string, unknown> = {}) => ({
  mygrid: 'EN52',
  rotatorModel: 2,
  rotatorHost: '',
  satDopplerOff: false,
  satVfoMap: 'main-down-sub-up',
  ...over,
})

beforeEach(() => {
  localStorage.clear()
  api.getSatDetail.mockReset()
  api.getSatDetail.mockImplementation(() => Promise.resolve(detail()))
  api.getSettings.mockReset()
  api.getSettings.mockImplementation(() => Promise.resolve(settings()))
  api.getSatTrackStatus.mockReset()
  api.getSatTrackStatus.mockImplementation(() => Promise.resolve(status()))
  api.getSatTransponder.mockReset()
  api.getSatTransponder.mockImplementation(() => Promise.resolve(held()))
  api.logQso.mockClear()
  api.fdLogManual.mockClear()
  api.contestLogManual.mockClear()
  api.contestLogSatellite.mockClear()
  api.qrzLookup.mockClear()
})
afterEach(cleanup)

/** Type a call into the section's log strip and commit it. */
async function logCall(call: string) {
  const strip = await screen.findByPlaceholderText('Call')
  await act(async () => {
    fireEvent.change(strip, { target: { value: call } })
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Log' }))
  })
  await waitFor(() => expect(api.logQso).toHaveBeenCalled())
  return lastLoggedRecord()
}

/** The arguments of the last `contestLogSatellite` call — `(call, fields, mode,
 *  submode)`, exactly as the strip sent them to the backend. Shaped like
 *  `lastLoggedRecord` below and for the same reason: the assertion is on what
 *  went over the wire, never on what the panel rendered. */
function lastContestArgs(): [string, [string, string][], string, string | undefined] {
  const calls = api.contestLogSatellite.mock.calls as unknown as [
    string,
    [string, string][],
    string,
    string | undefined,
  ][]
  return calls[calls.length - 1]
}

/** The record handed to `logQso` — what the backend (and then ADIF, and then
 *  LoTW) actually receives. Every assertion below is on THIS, never on what the
 *  panel renders. */
function lastLoggedRecord(): LoggedQso {
  const calls = api.logQso.mock.calls as unknown as LoggedQso[][]
  return calls[calls.length - 1][0]
}

describe('Satellites — logging the contact you just made', () => {
  it('renders the SHARED log strip in the section, not a second panel', async () => {
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const strip = await screen.findByPlaceholderText('Call')

    // The shared component's own root, and its own commit row. A section-local
    // copy would not carry these — and a copy is the thing the operator asked
    // us NOT to build ("logging sections exist in the phone area, can we drop
    // that in?").
    const panel = strip.closest('.log-entry')
    expect(panel, 'the log strip is not the shared LogEntry').not.toBeNull()
    expect(panel!.querySelector('.le-log-btn'), 'no commit row').not.toBeNull()
    // Three features nothing but LogEntry has: the other-radio override, the
    // callbook lookup and the private notes box. Their presence is the proof this
    // is the cockpits' strip rather than a lookalike built for this section.
    // (The park row used to stand here as the fourth. It is gone from this
    // section on purpose — see 'asks for no park row' below — so it can no longer
    // be the evidence.)
    expect(panel!.querySelector('.le-override-toggle'), 'no other-radio override').not.toBeNull()
    expect(panel!.querySelector('.le-lookup'), 'no callbook lookup').not.toBeNull()
    expect(panel!.querySelector('.le-notes'), 'no notes box').not.toBeNull()

    // Exactly one of them. Two log panels in one column is the bug this test exists to catch.
    expect(document.querySelectorAll('.log-entry').length).toBe(1)
  })

  it('is a SIBLING of the detail card, in the pass column, above Birds', async () => {
    // ⚠️ THIS ASSERTION INVERTED ON 2026-08-03, AND THE ARGUMENT MATTERS MORE
    // THAN THE ASSERTION — read it before "fixing" it back.
    //
    // WHAT IT USED TO SAY. The section was one long scrolling column: Doppler
    // readout → log → transponder cards → globe. Document order WAS scroll
    // order, and the claim was that an operator with seconds between overs
    // would never travel past two full-height square graphics to reach a form,
    // so the form had to come before them.
    //
    // WHY THAT IS THE WRONG QUESTION NOW. The pass rebuild took the surfaces
    // that argument was about OUT of this column entirely: the frequencies and
    // the transponder chooser are in the planning column (`.sats-radio`,
    // permanently on screen, never scrolled), and the globe sits beside the sky
    // dome in one bounded row. Nothing the operator needs mid-pass is behind the
    // form any more, so there is no travel to protect him from. What is left in
    // the pass column is the pass, the log, and the Birds catalog — which is the
    // one surface the operator himself put below the fold ("You can always
    // scroll down").
    //
    // THE NEW INVARIANT IS STRONGER THAN AN ORDERING, AND IT IS A BUG FIX.
    // LogEntry keeps every field in local state. Nested inside
    // `{selected && detail && …}` — which is where it was — hitting ✕, pressing
    // Escape, or clicking another bird UNMOUNTED it and destroyed a half-typed
    // contact, mid-pass, between overs. It is a sibling of `.sats-detail` now,
    // gated on the engine snapshot alone. `SatellitesView.remount.test.tsx`
    // proves the consequence; this proves the structure that allows it.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    await screen.findByPlaceholderText('Call')

    const side = document.querySelector('.sats-side')!
    const panel = document.querySelector('.log-entry')!
    const wrap = document.querySelector('.sats-log')!
    const detailCard = document.querySelector('.sats-detail')!
    const birds = document.querySelector('.sats-favmgr')!
    const cards = document.querySelector('[data-testid="sat-tp-list"]')!

    // ONE scroll owner: the strip lives in the column that already owns the
    // overflow and adds no scroller of its own.
    expect(side.contains(panel)).toBe(true)
    expect(wrap.querySelector('.log-entry')).toBe(panel)

    // A SIBLING, NOT A DESCENDANT. This is the whole fix: nothing about which
    // bird is open can unmount the form.
    expect(panel.closest('.sats-detail'), 'the log is nested in the detail card again').toBeNull()
    expect(wrap.parentElement).toBe(side)
    expect(detailCard.parentElement).toBe(side)

    // Pass card → log → Birds. Birds is the deliberate below-the-fold block.
    expect(
      detailCard.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_FOLLOWING,
      'the log strip is above the pass card',
    ).toBeTruthy()
    expect(
      wrap.compareDocumentPosition(birds) & Node.DOCUMENT_POSITION_FOLLOWING,
      'the Birds catalog is above the log strip',
    ).toBeTruthy()

    // The transponder chooser is in the OTHER column now — permanently on
    // screen, never behind the form. That is what retires the old ordering.
    expect(side.contains(cards), 'the chooser is back in the scrolling pass column').toBe(false)
    expect(cards.closest('.sats-plan'), 'the chooser left the planning column').not.toBeNull()
  })

  it('reports the call in its log strip, for the maps, and withdraws it when the screen closes', async () => {
    const heard = vi.fn()
    const view = render(<SatellitesView focusSat="RS-44" snap={snap()} onEntryCall={heard} />)
    fireEvent.change(await screen.findByPlaceholderText('Call'), { target: { value: 'K9AAA' } })
    await waitFor(() => expect(heard).toHaveBeenLastCalledWith('K9AAA'))
    view.unmount()
    expect(heard).toHaveBeenLastCalledWith('')
  })

  it('asks for no park row — there is no POTA/SOTA reference on a bird', async () => {
    // Operator, 0.28.1: "that section still has a pota/sota section, which is
    // shouldnt". NOT ASKED FOR rather than hidden: the section passes
    // `exchange="satellite"`, an exchange with no park in it, so the picker, the
    // reference search and the park-detail chip are never rendered — and they
    // take no vertical space in a column already shared with the sky dome (the
    // same column he asked to make smaller one message earlier).
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const panel = (await screen.findByPlaceholderText('Call')).closest('.log-entry')!
    expect(panel.querySelector('.le-park-row'), 'the POTA/SOTA row is still here').toBeNull()
    expect(panel.querySelector('.le-park-prog')).toBeNull()
    expect(panel.querySelector('.le-park-search')).toBeNull()
    expect(screen.queryByPlaceholderText(/^Park \(/)).toBeNull()
    expect(screen.queryByPlaceholderText(/^Summit \(/)).toBeNull()
  })

  it('takes the GRID the station passed you, and it reaches the record', async () => {
    // Operator, same message: "what about the sat, gridsquares features to log".
    // Grid-for-grid IS the satellite exchange — on a bird it is most of the
    // contact. The field was state-only before this: callbook-filled, printed in
    // the summary line, and impossible to TYPE, so a square passed on air could
    // not be logged at all. Asserted on the RECORD, never on the display.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const call = await screen.findByPlaceholderText('Call')
    const grid = screen.getByPlaceholderText('Grid')
    await act(async () => {
      fireEvent.change(call, { target: { value: 'W1AW' } })
    })
    await act(async () => {
      fireEvent.change(grid, { target: { value: 'fn31pr' } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log' }))
    })
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(lastLoggedRecord().grid).toBe('FN31PR')
  })

  // ---- NO PARK REACHES A SATELLITE RECORD, BY ANY PATH ----
  //
  // Removing the park ROW is not the same as removing the park. A pending
  // POTA/SOTA hunt is snapshot state that arrives whatever section the operator
  // is in, and the strip used to latch its reference into `logParkRef`. The
  // commit then asked "does this differ from the pending hunt?" and sent it as
  // `ota` when it did — which is exactly what a STALE latch looks like once the
  // hunt has ended or moved to another park. The record leaves as ADIF
  // SIG/SIG_INFO: a satellite contact filed as a park contact, with nothing on
  // screen to reveal, edit or clear it. That is worse than the visible row.
  //
  // Asserting on the RECORD in both cases, from the section, with the hunt in
  // the state that produces the stale latch — a chip check would pass while the
  // wire lied.
  const huntSnap = (hunt: unknown) =>
    snap({}, { hunt: hunt as never, mycall: 'KD9TAW' })

  async function logFromSection(call: string) {
    const field = await screen.findByPlaceholderText('Call')
    await act(async () => {
      fireEvent.change(field, { target: { value: call } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log' }))
    })
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    return lastLoggedRecord()
  }

  it('carries no park reference after a hunt ENDS mid-pass', async () => {
    const { rerender } = render(
      <SatellitesView focusSat="RS-44" snap={huntSnap({ program: 'POTA', reference: 'K-1234', call: 'W1AW' })} />,
    )
    await screen.findByPlaceholderText('Call')
    // The activator logs out / the engine clears the pend: hunt gone, any latched
    // reference now differs from "no hunt at all" and reads as an explicit entry.
    await act(async () => {
      rerender(<SatellitesView focusSat="RS-44" snap={huntSnap(null)} />)
    })
    const rec = await logFromSection('W1AW')
    expect(rec.ota ?? null, 'a park reference rode onto a satellite contact').toBeNull()
    expect(JSON.stringify(rec)).not.toContain('K-1234')
  })

  it('carries no park reference after a hunt SWITCHES to another park', async () => {
    const { rerender } = render(
      <SatellitesView focusSat="RS-44" snap={huntSnap({ program: 'POTA', reference: 'K-1234', call: 'W1AW' })} />,
    )
    await screen.findByPlaceholderText('Call')
    await act(async () => {
      rerender(
        <SatellitesView focusSat="RS-44" snap={huntSnap({ program: 'POTA', reference: 'K-9999', call: 'W1AW' })} />,
      )
    })
    const rec = await logFromSection('W1AW')
    expect(rec.ota ?? null, 'a park reference rode onto a satellite contact').toBeNull()
    expect(JSON.stringify(rec)).not.toContain('K-1234')
    expect(JSON.stringify(rec)).not.toContain('K-9999')
  })

  it('carries no park reference while a hunt is still LIVE and matching', async () => {
    // The third state, for completeness: the engine's callsign auto-tag owns
    // this one, and the strip must not double-report it either.
    render(
      <SatellitesView focusSat="RS-44" snap={huntSnap({ program: 'POTA', reference: 'K-1234', call: 'W1AW' })} />,
    )
    const rec = await logFromSection('W1AW')
    expect(rec.ota ?? null).toBeNull()
    expect(JSON.stringify(rec)).not.toContain('K-1234')
  })

  it('a callbook square the operator never typed cannot strand him mid-pass', async () => {
    // QRZ answers `grid` with whatever is in the profile. An 8-character
    // extended locator (probed live: FN31PR99) filled the field, failed the
    // strip's 4/6 check and DISABLED Log — on a pass, over a value nobody typed.
    // 8 is a legal ADIF GRIDSQUARE, so it is accepted and logged whole.
    api.qrzLookup.mockResolvedValueOnce({ call: 'W1AW', grid: 'FN31PR99', name: 'Hiram' } as never)
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const call = await screen.findByPlaceholderText('Call')
    await act(async () => {
      fireEvent.change(call, { target: { value: 'W1AW' } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Lookup' }))
    })
    await waitFor(() =>
      expect((screen.getByPlaceholderText('Grid') as HTMLInputElement).value).toBe('FN31PR99'),
    )
    const btn = screen.getByRole('button', { name: 'Log' }) as HTMLButtonElement
    expect(btn.disabled, 'the callbook locked the operator out of his own log').toBe(false)
    await act(async () => {
      fireEvent.click(btn)
    })
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(lastLoggedRecord().grid).toBe('FN31PR99')
  })

  it('logs an ORDINARY contact — no satellite fields reach the record', async () => {
    // THE DESCOPE, pinned. The panel answers "somewhere to log without leaving
    // the section" and nothing more: satellite tagging (ADIF PROP_MODE +
    // SAT_NAME, which LoTW needs for satellite credit) is not done yet, and a
    // guessed SAT_NAME is worse than none — LoTW rejects a name it does not
    // recognise. ABSENT, not null: `undefined`/null would still serialize a
    // decision the operator never made.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const rec = await logCall('W1AW')

    expect(Object.prototype.hasOwnProperty.call(rec, 'propMode')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(rec, 'satName')).toBe(false)
    // Nothing else derived from the bird either — no name in any field that
    // reaches the log. (`comment`/`notes` are the plausible smuggling routes.)
    expect(JSON.stringify(rec)).not.toContain('RS-44')

    // What it DOES carry is the station state, exactly as the Phone strip
    // carries it: the operator's own dial and band.
    expect(rec.call).toBe('W1AW')
    expect(rec.band).toBe('70cm')
    expect(rec.freqMhz).toBeCloseTo(435.64332, 5)
  })

  it('logs no satellite fields even with the transponder still HELD', async () => {
    // The mirror of the engine-side regression fix
    // (a_qso_logged_while_a_transponder_is_held_carries_no_satellite_fields).
    // A held bird used to tag the record at the backend funnel; the section
    // must not put one back on the front end either.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const rec = await logCall('W1AW')
    expect(rec.propMode ?? null).toBeNull()
    expect(rec.satName ?? null).toBeNull()
  })

  it('says plainly, in the section, when a contact is tagged as a satellite QSO — and when it is not', async () => {
    // Operator-facing honesty: nobody should wait months for LoTW satellite
    // credit that was never requested. If this line goes, the panel starts
    // lying by omission.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    await screen.findByPlaceholderText('Call')
    const note = document.querySelector('.sats-log-note')!
    expect(note, 'the honesty line is gone').not.toBeNull()
    // 1.14.0: Nexus TAGS a contact on the downlink of a satellite LoTW lists, including after
    // the bird sets. The note used to say it never tagged at all — false since 2026-08-10.
    // It must also still say when a contact is NOT tagged (a bird LoTW does not list — RS-44,
    // the one rendered here, is exactly that case — or a contact off the downlink).
    expect(note.textContent).toMatch(/tags it for you/i)
    expect(note.textContent).toMatch(/downlink of a satellite LoTW lists/i)
    expect(note.textContent).toMatch(/ordinary contact/i)
    expect(note.textContent).toMatch(/PROP_MODE/)
    expect(note.textContent).toMatch(/SAT_NAME/)
    // AND that the cost is not only an upload one. Nexus decides "satellite
    // QSO?" locally from PROP_MODE (`qso_is_sat`), so the Satellite-VUCC totals
    // on the Awards screen and the satellite needs board miss it too. A note
    // that named only LoTW would leave an operator watching an in-app counter
    // that is never going to move.
    expect(
      note.textContent,
      'the note frames this as an upload-only matter — it is not',
    ).toMatch(/Nexus.s own satellite totals/i)
    // AND the two things that make "add the fields yourself" actionable rather
    // than a shrug. Both are pinned in Rust at their real sites — TQSL's
    // pair validation (see `Engine::log_qso`) and the award fold
    // (`a_two_metre_satellite_contact_is_credited_to_terrestrial_vucc`) — and
    // this asserts the operator is actually told: adding only one field gets
    // the record refused, and leaving both off is not a neutral omission on a
    // metre band, it hands the grid to the wrong award.
    expect(
      note.textContent,
      'the note says "add the fields" without saying it must be both — one alone is refused',
    ).toMatch(/both/i)
    expect(
      note.textContent,
      'the note calls this a missing credit; on 2 m it is a WRONG credit',
    ).toMatch(/terrestrial VUCC/i)
  })

  it('logs the mode the station is on, folded to the closed ADIF enumeration', async () => {
    // The same rule and the same field the Phone strip logs on. USB is an ADIF
    // SUBMODE — `<MODE>USB` gets the whole record rejected on LoTW upload — so
    // it folds to SSB. Nothing about the bird feeds this.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    expect((await logCall('W1AW')).mode).toBe('SSB')
  })

  it('logs FM when the station is on FM, and CW with the right default report', async () => {
    render(<SatellitesView focusSat="RS-44" snap={snap({ sideband: 'FM' })} />)
    expect((await logCall('W1AW')).mode).toBe('FM')
    cleanup()

    api.logQso.mockClear()
    render(<SatellitesView focusSat="RS-44" snap={snap({ sideband: 'CW' })} />)
    const rec = await logCall('W1AW')
    expect(rec.mode).toBe('CW')
    expect(rec.rstSent, 'a CW contact defaults to a three-digit report').toBe('599')
  })

  it('an FM pass and then CW with the section on screen: the reports nobody typed become 599, and the contact logs them', async () => {
    const view = render(<SatellitesView focusSat="RS-44" snap={snap({ sideband: 'FM' })} />)
    const entry = (await screen.findByPlaceholderText('Call')).closest('.log-entry') as HTMLElement
    const reports = () => ['Sent', 'Rcvd'].map((name) => (within(entry).getByLabelText(name) as HTMLInputElement).value)
    expect(reports(), 'control: on FM').toEqual(['59', '59'])
    view.rerender(<SatellitesView focusSat="RS-44" snap={snap({ sideband: 'CW' })} />)
    expect(reports(), 'moved to CW').toEqual(['599', '599'])
    const rec = await logCall('W1AW')
    expect([rec.mode, rec.rstSent, rec.rstRcvd]).toEqual(['CW', '599', '599'])
  })

  // ---- THE TWO DISCLOSED DIVERGENCES ----
  //
  // Both are assertions on behaviour that is DEFERRED, not decided: the shared
  // strip was dropped in unchanged, and these are what "unchanged" costs. They
  // are pinned so the docs cannot drift off them, and so that whoever fixes
  // either one is handed the paragraphs to delete — these tests go red on the
  // fix, which is the coupling.

  it("records the tier's mode on a digital section — the old SSB fold is dead", async () => {
    // The sat-FT batch (2026-08-10) made this strip tier-aware: on a DIGITAL
    // operating section the record carries the tier's own registered name (the
    // engine's log-mode strings, used verbatim), never the sideband the data
    // mode was generated on. This flips the old disclosed defect
    // ("records SSB on a digital tier"); the guide's "does not do yet" note
    // and the CHANGELOG disclosure went with it.
    render(
      <SatellitesView
        focusSat="RS-44"
        snap={snap({ sideband: 'USB', operatingMode: 'digital' }, { link: { tier: 'Q65' } })}
      />,
    )
    expect((await logCall('W1AW')).mode).toBe('Q65')
    cleanup()

    // The SECTION gate is load-bearing: link.tier always names a tier (the
    // decoder is always set to something), so a voice pass worked from the
    // Phone section must still fold by SIDEBAND — labelling it FT8 would be
    // the same defect pointing the other way.
    api.logQso.mockClear()
    render(
      <SatellitesView
        focusSat="RS-44"
        snap={snap({ sideband: 'USB', operatingMode: 'phone' }, { link: { tier: 'FT8' } })}
      />,
    )
    expect((await logCall('W1AW')).mode).toBe('SSB')
    cleanup()

    // And an FM bird worked from a non-digital section still records FM.
    api.logQso.mockClear()
    render(
      <SatellitesView
        focusSat="RS-44"
        snap={snap({ sideband: 'FM', operatingMode: 'phone' }, { link: { tier: 'TempoFast' } })}
      />,
    )
    expect((await logCall('W1AW')).mode).toBe('FM')
  })

  it.each([
    ['an FM bird after FT8', { operatingMode: 'digital', sideband: 'FM', heldLogMode: 'fm' }, 'FM'],
    ['a linear bird by voice after FT8', { operatingMode: 'digital', heldLogMode: 'ssb' }, 'SSB'],
    ['FT8 through a bird from the FT screen', { operatingMode: 'digital', heldLogMode: '' }, 'FT8'],
    ['a linear bird by voice after RTTY', { operatingMode: 'rtty', heldLogMode: 'ssb' }, 'SSB'],
    ['an FM bird after PSK', { operatingMode: 'keyboard', keyboardMode: 'PSK31', sideband: 'FM', heldLogMode: 'fm' }, 'FM'],
    ['a linear bird after CW, the radio on CW', { operatingMode: 'cw', heldLogMode: 'cw' }, 'CW'],
    ['CW up over an FM downlink', { operatingMode: 'cw', sideband: 'FM', heldLogMode: 'cw' }, 'CW'],
    ['no bird tuned, CW before', { operatingMode: 'cw', heldLogMode: '' }, 'SSB'],
    ['no bird tuned, RTTY before', { operatingMode: 'rtty', heldLogMode: '' }, 'SSB'],
    ['no bird tuned, PSK before', { operatingMode: 'keyboard', keyboardMode: 'PSK31', heldLogMode: '' }, 'SSB'],
    ['no bird tuned, JTTY before', { operatingMode: 'keyboard', keyboardMode: 'JTTY', heldLogMode: '' }, 'SSB'],
    ['an FM bird after CW', { operatingMode: 'cw', sideband: 'FM', heldLogMode: 'fm' }, 'FM'],
    ['an FM bird in Phone', { operatingMode: 'phone', sideband: 'FM', phoneMode: 'fm', heldLogMode: '' }, 'FM'],
    ['AM picked in Phone', { operatingMode: 'phone', phoneMode: 'am', heldLogMode: '' }, 'AM'],
    // Worked on the mode's own screen with the bird held: the station says the contact is the section's.
    ['sound card CW through a linear bird', { operatingMode: 'cw', heldLogMode: '', satSectionMode: true }, 'CW'],
    ['RTTY through a linear bird', { operatingMode: 'rtty', heldLogMode: '', satSectionMode: true }, 'RTTY'],
    ['RTTY through an FM bird', { operatingMode: 'rtty', sideband: 'FM', heldLogMode: '', satSectionMode: true }, 'RTTY'],
    ['PSK through a bird', { operatingMode: 'keyboard', keyboardMode: 'PSK31', heldLogMode: '', satSectionMode: true }, 'PSK31'],
    ['QPSK through a bird', { operatingMode: 'keyboard', keyboardMode: 'QPSK31', heldLogMode: '', satSectionMode: true }, 'QPSK31'],
    ['JTTY through a bird', { operatingMode: 'keyboard', keyboardMode: 'JTTY', heldLogMode: '', satSectionMode: true }, 'JTTY'],
    ['FT8 through a bird, the station says the same', { operatingMode: 'digital', heldLogMode: '', satSectionMode: true }, 'FT8'],
    ['the next bird, by voice after RTTY', { operatingMode: 'rtty', heldLogMode: 'ssb', satSectionMode: false }, 'SSB'],
  ])('starts on the mode the radio is in: %s', async (_what, radio, want) => {
    render(<SatellitesView focusSat="RS-44" snap={snap(radio, { link: { tier: 'FT8' } })} />)
    const rec = await logCall('W1AW')
    const rst = ['SSB', 'FM', 'AM', 'FT8'].includes(want) ? '59' : '599'
    expect([rec.mode, rec.rstSent, rec.rstRcvd]).toEqual([want, rst, rst])
  })

  // THE CONTACT WAS MADE IN THE MODE THE STRIP SHOWED AS THE CALL WAS TYPED. What ends after that (the pass, the
  // track, the station's word for it) changes nothing in the line; the next contact starts on the radio's mode again.
  const AFTER: [string, Record<string, unknown>, string][] = [
    ['FT8', { operatingMode: 'digital' }, 'FT8'],
    ['CW', { operatingMode: 'cw' }, 'SSB'],
    ['RTTY', { operatingMode: 'rtty' }, 'SSB'],
    ['PSK', { operatingMode: 'keyboard', keyboardMode: 'PSK31' }, 'SSB'],
    ['JTTY', { operatingMode: 'keyboard', keyboardMode: 'JTTY' }, 'SSB'],
  ]
  const strip = (radio: Record<string, unknown>, top: Record<string, unknown> = {}) => (
    <SatellitesView focusSat="RS-44" snap={snap(radio, { link: { tier: 'FT8' }, ...top })} />
  )
  const poll = () => act(async () => { await new Promise((r) => setTimeout(r, 2100)) })
  it.each(AFTER.flatMap(([after, section, own]) => [['ssb', 'SSB'], ['fm', 'FM'], ['cw', 'CW']].map(([held, want]) => ({ after, section, own, held, want }))))(
    'after $after, a call typed on $want, then everything ends: $want, and the next contact $own',
    async ({ section, own, held, want }) => {
      const view = render(strip({ ...section, heldLogMode: held }))
      fireEvent.change(await screen.findByPlaceholderText('Call'), { target: { value: 'W1AW' } })
      view.rerender(strip({ ...section, heldLogMode: '' }))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log' })) })
      await waitFor(() => expect(api.logQso).toHaveBeenCalled())
      expect(lastLoggedRecord().mode).toBe(want)
      api.logQso.mockClear()
      expect((await logCall('K1ABC')).mode, 'the next contact').toBe(own)
    },
  )

  it('a call typed, the hold gone and the station read again: the mode stands', async () => {
    const view = render(strip({ operatingMode: 'digital', heldLogMode: 'ssb' }))
    await poll()
    fireEvent.change(await screen.findByPlaceholderText('Call'), { target: { value: 'W1AW' } })
    api.getSatTransponder.mockImplementation(() => Promise.resolve(null))
    view.rerender(strip({ operatingMode: 'digital', heldLogMode: '' }))
    await poll()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log' })) })
    expect(lastLoggedRecord().mode).toBe('SSB')
  })

  it('a transponder picked with a call typed is followed, and its mode stands when it ends', async () => {
    api.getSatTransponder.mockImplementation(() => Promise.resolve(null))
    const view = render(strip({ operatingMode: 'digital', heldLogMode: '' }))
    fireEvent.change(await screen.findByPlaceholderText('Call'), { target: { value: 'W1AW' } })
    api.getSatTransponder.mockImplementation(() => Promise.resolve(held()))
    view.rerender(strip({ operatingMode: 'digital', heldLogMode: 'ssb' }))
    await poll()
    api.getSatTransponder.mockImplementation(() => Promise.resolve(null))
    await poll()
    view.rerender(strip({ operatingMode: 'digital', heldLogMode: '' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log' })) })
    expect(lastLoggedRecord().mode).toBe('SSB')
  })

  it('a call left in the strip over a page switch comes back with its mode', async () => {
    api.getSatTransponder.mockImplementation(() => Promise.resolve(null))
    const view = render(strip({ operatingMode: 'digital', heldLogMode: 'ssb' }))
    fireEvent.change(await screen.findByPlaceholderText('Call'), { target: { value: 'W1AW' } })
    await act(async () => {})
    view.unmount()
    render(strip({ operatingMode: 'digital', heldLogMode: '' }))
    expect(((await screen.findByPlaceholderText('Call')) as HTMLInputElement).value, 'control: the draft').toBe('W1AW')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log' })) })
    expect(lastLoggedRecord().mode).toBe('SSB')
  })

  it('in Field Day the class stands with the mode: phone, not digital', async () => {
    const fd = { fieldDay: fieldDay() }
    const view = render(strip({ operatingMode: 'digital', heldLogMode: 'ssb' }, fd))
    fireEvent.change(await screen.findByLabelText(/^Call/, { selector: 'input.le-fd-input-call' }), { target: { value: 'W1AW' } })
    view.rerender(strip({ operatingMode: 'digital', heldLogMode: '' }, fd))
    fireEvent.change(screen.getByLabelText(/^Class/), { target: { value: '1D' } })
    fireEvent.change(screen.getByLabelText(/^Section/), { target: { value: 'IL' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log FD' })) })
    await waitFor(() => expect(api.contestLogSatellite).toHaveBeenCalled())
    expect(lastContestArgs()[2]).toBe('PH')
  })

  it('in Field Day a RTTY contact through a bird is digital, and RTTY by name', async () => {
    render(strip({ operatingMode: 'rtty', heldLogMode: '', satSectionMode: true }, { fieldDay: fieldDay() }))
    fireEvent.change(await screen.findByLabelText(/^Call/, { selector: 'input.le-fd-input-call' }), { target: { value: 'W1AW' } })
    fireEvent.change(screen.getByLabelText(/^Class/), { target: { value: '1D' } })
    fireEvent.change(screen.getByLabelText(/^Section/), { target: { value: 'IL' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log FD' })) })
    await waitFor(() => expect(api.contestLogSatellite).toHaveBeenCalled())
    expect(lastContestArgs().slice(2, 4)).toEqual(['DIG', 'RTTY'])
  })

  it("the override's mode picker covers FT8/FT4 and no other digital tier", async () => {
    // ⚠️ THE WORKAROUND, MEASURED. The CHANGELOG and the guide send an operator
    // on a data mode to "Log a contact from another radio and pick the mode by
    // hand". That advice is only as good as the picker's option list, which is
    // LogEntry's `LOG_MODES` and nothing more — so it works on FT8 and FT4 and
    // has no entry at all for FT2, Q65, JT65, MSK144, WSPR, FST4/FST4W or Tempo.
    // Advice that fails when followed is worse than none, so the wording names
    // the two tiers it covers and sends the rest to the Logbook's free-text
    // Mode field. This test is what keeps those sentences honest: widen
    // `LOG_MODES` and it goes red, which is the cue to widen the prose too.
    //
    // ⚠️ WIDENED ONCE, DELIBERATELY (#159, 2026-08-28): PSK31 and QPSK31 joined the list
    // when the PSK cockpit got a log strip and needed to name its own mode.
    //
    // THE QUESTION THAT HAD TO BE ANSWERED FIRST, because widening a list to make a test
    // pass is how a constraint dies: does PSK belong in the picker ON THIS SURFACE, or did
    // a keyboard-mode change leak into the satellite view? It BELONGS, and not by
    // indulgence — PSK31 through a linear transponder is real, documented satellite
    // operating, and two birds carried transponders built for exactly it (the US Naval
    // Academy's PSAT/NO-84 and PSAT2). An operator who worked one of those on a rig Nexus
    // does not control has to be able to name the mode, and before this the picker could
    // not. Scoping `LOG_MODES` per exchange to keep this list frozen would have REMOVED a
    // legitimate satellite mode to protect a sentence about something else.
    //
    // What the sentence actually claims is untouched: it is about the WSJT-X TIERS reachable
    // from this section, and the loop below — the half that carries the claim — still finds
    // none of them. The released 0.28.x note spelling the old list out is history, and stays
    // as written.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const strip = await screen.findByPlaceholderText('Call')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /another radio/i }))
    })
    const picker = strip
      .closest('.log-entry')!
      .querySelector('.le-ov-mode') as HTMLSelectElement | null
    expect(picker, 'the override has no mode picker at all').not.toBeNull()
    const offered = Array.from(picker!.options).map((o) => o.value)
    // FREEDV (2026-10-14) is digital VOICE, not a WSJT-X tier, and FreeDV is worked through
    // QO-100: the same kind of addition PSK31 was.
    expect(offered).toEqual(['SSB', 'FM', 'AM', 'CW', 'RTTY', 'PSK31', 'QPSK31', 'FT8', 'FT4', 'FREEDV'])
    for (const tier of [
      'FT2',
      'Q65',
      'JT65',
      'MSK144',
      'WSPR',
      'FST4',
      'TempoFast',
      'TempoDeep',
    ]) {
      expect(
        offered,
        `${tier} is now in the picker — the guide may stop sending it to the Logbook`,
      ).not.toContain(tier)
    }
  })

  it('logs into a RUNNING Field Day session, on the BIRD — the FD divergence, now fixed', async () => {
    // ⚠️ THIS ASSERTION INVERTED ON 2026-09-22, AND THE OLD ONE IS WORTH READING.
    //
    // It said: App.tsx passes `fieldDay` to CwCockpit and PhoneCockpit, each of
    // which adds its own literal `fdMode` ("CW" / "PH") on the way down to
    // LogEntry, so those strips route into the contest log while FD runs. This
    // section got neither, so a satellite contact made during Field Day landed
    // in the general log and earned the club nothing — with FD visibly running
    // everywhere else in the app.
    //
    // The section now passes both. THE HALF THAT IS NOT JUST WIRING is the
    // command it routes to: `contestLogSatellite`, not `contestLogManual`. The
    // ordinary contest path stamps the band the radio is on at the moment you
    // type, and an operator turning a rotator by hand logs when their hands are
    // free — after LOS, with the radio back on the HF run. Wiring FD in through
    // that path would have shipped the exact bug the guide warned about: a
    // 70 cm pass filed on 20 m in the Cabrillo and on the N1MM / N3FJP wire.
    // The band's real source is the engine's held transponder and is pinned in
    // Rust (`a_field_day_satellite_contact_keeps_the_birds_band_after_the_pass`),
    // which is where the band exists; what is pinned HERE is that this strip
    // reaches that path at all, and never the dial-band one.
    render(<SatellitesView focusSat="RS-44" snap={snap({}, { fieldDay: fieldDay() })} />)
    // ⚠️ THE CALL BOX IS FOUND BY ITS CONTEST CAPTION HERE, AND THAT IS THE
    // FIRST EVIDENCE THE SWAP HAPPENED: the general strip's Call box shows the
    // word "Call" as its placeholder, the contest one none. A
    // `findByPlaceholderText('Call')` that still resolved would mean the strip
    // never went FD-aware.
    expect(screen.queryByPlaceholderText('Call'), 'the strip is still the general one').toBeNull()
    const strip = await screen.findByLabelText(/^Call/, { selector: 'input.le-fd-input-call' })
    await act(async () => {
      fireEvent.change(strip, { target: { value: 'W1AW' } })
    })
    // The contest layout, and it is the shared one: Call plus a box per received
    // slot. The exchange has to be complete or `logIt` bails before any command.
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Class/), { target: { value: '1D' } })
    })
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Section/), { target: { value: 'IL' } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log FD' }))
    })
    await waitFor(() => expect(api.contestLogSatellite).toHaveBeenCalled())

    // The contact went to the CONTEST log, and to the satellite-aware command.
    const [call, fields, mode] = lastContestArgs()
    expect(call).toBe('W1AW')
    expect(fields).toEqual([
      ['CLASS', '1D'],
      ['SECTION', 'IL'],
    ])
    // SSB is the scoring class PH — the strip folds its ADIF mode to the three
    // Field Day classes rather than sending the ADIF name.
    expect(mode).toBe('PH')

    // And NOT to the general log, nor to the dial-band contest path — either
    // would be the bug, one in a different place.
    expect(api.logQso, 'the contact went to the general log during Field Day').not.toHaveBeenCalled()
    expect(
      api.contestLogManual,
      'the satellite strip used the dial-band contest path — a pass typed up after LOS files on the HF run',
    ).not.toHaveBeenCalled()
  })

  it('folds a digital tier to the DIG class and names the mode that was on the air', async () => {
    // The `DIG` half of the fold, and it is a scoring correctness matter: the
    // engine fills a bare `DIG` from `FieldDayLog::current_submode`, which
    // tracks the FT tier alone, so a Q65 pass logged as bare `DIG` exports as
    // "FT8" — the wrong mode in ADIF, "DG" where ARRL wants the real one.
    render(
      <SatellitesView
        focusSat="RS-44"
        snap={snap({ operatingMode: 'digital' }, { fieldDay: fieldDay(), link: { tier: 'Q65' } })}
      />,
    )
    const strip = await screen.findByLabelText(/^Call/, { selector: 'input.le-fd-input-call' })
    await act(async () => {
      fireEvent.change(strip, { target: { value: 'W1AW' } })
    })
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Class/), { target: { value: '1D' } })
    })
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/^Section/), { target: { value: 'IL' } })
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Log FD' }))
    })
    await waitFor(() => expect(api.contestLogSatellite).toHaveBeenCalled())
    const [, , mode, submode] = lastContestArgs()
    expect(mode).toBe('DIG')
    expect(submode, 'a Q65 pass would be exported as FT8').toBe('Q65')
  })

  it('still logs an ordinary contact when Field Day is NOT running', async () => {
    // The control for the two above, and the one that keeps the wiring from
    // being a one-way door: with no session the strip is exactly what it was —
    // the general logbook, the Grid box, no contest command touched.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    expect((await logCall('W1AW')).call).toBe('W1AW')
    expect(api.contestLogSatellite).not.toHaveBeenCalled()
    expect(api.contestLogManual).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Grid')).toBeTruthy()
  })

  it('takes TWO Enters on a fresh call: the first looks it up, the second logs', async () => {
    // What the guide has to say, because it is what the strip does. The first
    // Enter on an un-enriched call fires the callbook lookup and swallows the
    // commit (`onCallEnter` → `triedLookupRef`); only the next one logs. A guide
    // that says "type the call, press Enter" sends an operator away from the
    // radio believing a contact is in the log when it is not.
    render(<SatellitesView focusSat="RS-44" snap={snap()} />)
    const call = await screen.findByPlaceholderText('Call')
    await act(async () => {
      fireEvent.change(call, { target: { value: 'W1AW' } })
    })
    await act(async () => {
      fireEvent.keyDown(call, { key: 'Enter' })
    })
    await waitFor(() => expect(api.qrzLookup).toHaveBeenCalledWith('W1AW'))
    expect(api.logQso, 'the first Enter logged the contact').not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.keyDown(call, { key: 'Enter' })
    })
    await waitFor(() => expect(api.logQso).toHaveBeenCalled())
    expect(lastLoggedRecord().call).toBe('W1AW')
  })
})
