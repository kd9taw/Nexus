// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import { SstvView } from './SstvView'
import { ConfirmHost } from '../confirm'
import * as api from '../api'
import { EN } from '../i18n'
import type { AppSnapshot, SstvHealth, SstvState } from '../types'
import { SSTV_VIEWER_PANEL, SSTV_VIEWER_PATH_KEY } from './SstvViewer'
import { setRemoteStation } from '../features/durableStore'

// The idle band view mounts the real Waterfall, which needs `window.matchMedia`
// and a working canvas 2D context — jsdom provides neither. These tests are about
// the SSTV panel, so the waterfall is stubbed rather than propped up.
vi.mock('./Waterfall', () => ({ Waterfall: () => null }))
// The rotor strip has its own suite (SstvView.rotor.test.tsx), and it reaches the rotator on mount.
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
// Radix Popper (the header's band menu) observes its elements with a ResizeObserver jsdom lacks.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

vi.mock('../api', () => ({
  getSstvState: vi.fn(),
  sstvArm: vi.fn(),
  sstvAutoArm: vi.fn(),
  getLicensedBandPlan: vi.fn(),
  sstvSend: vi.fn(),
  sstvStop: vi.fn(),
  setOperatingMode: vi.fn(),
  // The Settings SSTV drive reaches the rig through this on the Send path. A verb the
  // component imports but the factory omits is not a silent no-op — Vitest throws
  // 'No "setRfPower" export is defined on the "../api" mock' the first time it is touched.
  setRfPower: vi.fn(async () => {}),
  // #130: the gallery's Reveal-in-folder.
  revealSstvGallery: vi.fn(async () => {}),
  // From afar: the station's pictures, listed to save here.
  shackFileList: vi.fn(async () => []),
  // #202: the manual receive start.
  sstvManualRx: vi.fn(),
  // The picture viewer's own window.
  openPanelWindow: vi.fn(async () => {}),
}))
// withErrorToast passes through to its action so the Send path exercises the real
// setOperatingMode → sstvSend sequence (returns null on reject, like the real one).
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => {
    try {
      return await action()
    } catch {
      return null
    }
  }),
}))

const getSstvState = api.getSstvState as ReturnType<typeof vi.fn>
const sstvArm = api.sstvArm as ReturnType<typeof vi.fn>
const sstvAutoArm = api.sstvAutoArm as ReturnType<typeof vi.fn>
const getLicensedBandPlan = api.getLicensedBandPlan as ReturnType<typeof vi.fn>
const sstvSend = api.sstvSend as ReturnType<typeof vi.fn>
const sstvStop = api.sstvStop as ReturnType<typeof vi.fn>
const setOperatingMode = api.setOperatingMode as ReturnType<typeof vi.fn>
const setRfPower = api.setRfPower as ReturnType<typeof vi.fn>

const snap = {
  // ⚠️ REQUIRED, and not decoration: SSTV identifies the station by burning this call
  // into the transmitted picture, so Send refuses without it (see the guard below).
  mycall: 'KD9TAW',
  radio: {
    dialMhz: 14.23,
    band: '20m',
    catOk: true,
    sideband: 'USB',
    transmitting: false,
    txEnabled: true,
    tuning: false,
    txAllowed: true,
  },
} as unknown as AppSnapshot

const NO_HEALTH: SstvHealth = {
  armed: false,
  audioPeak: 0,
  lastAudioUnix: null,
  drains: 0,
  visSeen: 0,
  lastVisUnix: null,
  unknownVis: 0,
  lastUnknownVisCode: null,
  lastUnknownVisUnix: null,
  images: 0,
  lastImageUnix: null,
  transmitting: false,
}

const IDLE: SstvState = {
  armed: false,
  mode: null,
  linesDone: 0,
  linesTotal: 0,
  previewRgbBase64: null,
  previewWidth: 0,
  previewHeight: 0,
  hedrShiftHz: 0,
  gallery: [],
  health: NO_HEALTH,
  sending: false,
  txMode: null,
  txProgress: 0,
  txElapsedSecs: 0,
  txTotalSecs: 0,
}

beforeEach(() => {
  getSstvState.mockReset().mockResolvedValue(IDLE)
  sstvArm.mockReset().mockResolvedValue({ ...IDLE, armed: true })
  // Opening the view starts the receiver; the default here keeps the tests that are
  // NOT about arming on the pre-existing disarmed shape.
  sstvAutoArm.mockReset().mockResolvedValue(IDLE)
  getLicensedBandPlan.mockReset().mockResolvedValue([])
  sstvSend.mockReset().mockResolvedValue({ ...IDLE, sending: true, txMode: 'Scottie 1' })
  sstvStop.mockReset().mockResolvedValue(IDLE)
  setOperatingMode.mockReset().mockResolvedValue(snap)
  // Resolved, not bare: the Send path does `setRfPower(…).catch(…)`, so a reset that left it
  // returning undefined would throw on `.catch` instead of testing anything.
  setRfPower.mockReset().mockResolvedValue(undefined)
})
afterEach(cleanup)

describe('SstvView RX wiring', () => {
  it('renders without a snapshot (canvas empty-state + gallery, no header)', async () => {
    render(<SstvView snap={null} />)
    // The idle caption says what the RECEIVER is doing. With no state polled yet it
    // reads as stopped — never the old fixed "Tune 14.230 / 145.800" hint, which said
    // the same thing whether the app was deaf, stopped, or fine.
    expect(screen.getByText(/receiver is stopped/i)).toBeTruthy()
    expect(screen.getByText('Gallery')).toBeTruthy()
    // No snapshot → no CockpitHeader (it needs live radio state).
    expect(document.querySelector('.cockpit-header')).toBeNull()
    await waitFor(() => expect(getSstvState).toHaveBeenCalled())
  })

  it('arms the receiver through sstv_arm and shows the armed waiting state', async () => {
    render(<SstvView snap={snap} />)
    // The TX strip shows the TX state (the latch is read-only here — the arm handler is
    // supplied by App in the real app; the dedicated arm test below covers the toggle).
    expect(document.querySelector('.cockpit-txstrip .cq-statecap')).not.toBeNull()
    const arm = await screen.findByText('Arm')
    fireEvent.click(arm)
    expect(sstvArm).toHaveBeenCalledWith(true)
    await screen.findByText('Armed')
    // Slant trim is decoder-automatic; the manual control stays disabled.
    const slant = screen.getByLabelText(
      'SSTV slant trim (disabled — decoder not wired yet)',
    ) as HTMLInputElement
    expect(slant.disabled).toBe(true)
  })

  it('exposes the Enable-Tx arm in the header and toggles it (the SSTV cockpit has no other TX arm)', async () => {
    const onSetTxEnabled = vi.fn()
    render(
      <SstvView
        snap={{ ...snap, radio: { ...snap.radio, txEnabled: false } } as AppSnapshot}
        onSetTxEnabled={onSetTxEnabled}
      />,
    )
    // TX disarmed → the pill is a clickable "TX Off" arm; clicking it enables transmit.
    const arm = await screen.findByRole('button', { name: /tx off/i })
    fireEvent.click(arm)
    expect(onSetTxEnabled).toHaveBeenCalledWith(true)
  })

  it('presents an in-flight VIS-detected image honestly ("decoding…" before lines land)', async () => {
    getSstvState.mockResolvedValue({
      ...IDLE,
      armed: true,
      mode: 'Scottie 1',
      linesDone: 0,
      linesTotal: 256,
    })
    render(<SstvView snap={snap} />)
    // Two-pass core: mode + total show immediately, lines land at completion —
    // never a fake progress count.
    await screen.findByText(/decoding Scottie 1…/)
    expect(screen.getByText('SSTV · Scottie 1')).toBeTruthy()
  })

  it('shows the line count once lines actually land', async () => {
    getSstvState.mockResolvedValue({
      ...IDLE,
      armed: true,
      mode: 'Robot 36',
      linesDone: 240,
      linesTotal: 240,
      previewRgbBase64: btoa('\x01\x02\x03\x04\x05\x06'),
      previewWidth: 2,
      previewHeight: 1,
    })
    render(<SstvView snap={snap} />)
    await screen.findByText('Robot 36 — 240/240 lines')
    expect(document.querySelector('.sstv-live-canvas')).toBeTruthy()
  })

  it('renders the gallery newest-first with mode / UTC / frequency captions', async () => {
    getSstvState.mockResolvedValue({
      ...IDLE,
      gallery: [
        {
          path: '/data/sstv-gallery/20260717T150000Z_scottie1.bmp',
          mode: 'Scottie 1',
          finishedUtc: '2026-07-17T15:00:00Z',
          freqMhz: 14.23,
          lines: 256,
        },
        {
          path: '/data/sstv-gallery/20260717T153000Z_pd120.bmp',
          mode: 'PD120',
          finishedUtc: '2026-07-17T15:30:00Z',
          freqMhz: 145.8,
          lines: 496,
          fskId: 'KD9TAW',
        },
      ],
    })
    render(<SstvView snap={snap} />)
    await screen.findByText('PD120')
    const modes = Array.from(document.querySelectorAll('.sstv-thumb-mode')).map(
      (el) => el.textContent,
    )
    // Backend list is oldest-first; the gallery shows newest first.
    expect(modes).toEqual(['PD120', 'Scottie 1'])
    expect(screen.getByText('2026-07-17 15:30Z · 145.800 MHz')).toBeTruthy()
    expect(screen.getByText('2026-07-17 15:00Z · 14.230 MHz')).toBeTruthy()
    // The FSK-ID badge renders only for the entry that carries one — the
    // Scottie 1 entry (no fskId) shows no callsign badge.
    expect(screen.getByText('KD9TAW')).toBeTruthy()
    expect(document.querySelectorAll('.sstv-thumb-call').length).toBe(1)
  })

  it('offers the licensed SSTV band plan (ISS 145.800 star) and QSYs through onSetFrequency', async () => {
    getLicensedBandPlan.mockResolvedValue([
      {
        band: '2m',
        group: 'VHF',
        dialMhz: 145.8,
        mode: 'FM',
        label: '2 m · ISS downlink',
        note: 'ARISS events transmit PD120 images here',
      },
    ])
    const onSetFrequency = vi.fn()
    render(<SstvView snap={snap} onSetFrequency={onSetFrequency} />)
    expect(getLicensedBandPlan).toHaveBeenCalledWith('sstv')
    // The band dropdown is a Nexus menu (BandMenu.tsx): open it from the keyboard, pick the item.
    const trigger = await screen.findByRole('button', { name: /^Band channel preset/ })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^2 m · ISS downlink/ }))
    expect(onSetFrequency).toHaveBeenCalledWith(145.8, '2m', 'FM')
  })

  it('does not poll while inactive (hidden keep-alive host)', () => {
    render(<SstvView snap={snap} active={false} />)
    expect(getSstvState).not.toHaveBeenCalled()
  })
})

// jsdom lacks a real 2D canvas, so we stub getContext (drawImage no-op +
// getImageData returning a zero-filled buffer of the requested size) and Image
// (fires onload with a synthetic 120×90 source) so the cover-crop + RGB-pack path
// runs. The packed base64's LENGTH tracks the mode's pixel count, which is what
// the (width, height) passed to sstvSend proves.
class MockImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 120
  naturalHeight = 90
  width = 120
  height = 90
  set src(_v: string) {
    queueMicrotask(() => this.onload?.())
  }
}

function installCanvasStubs() {
  const ctx = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    // The composer burns the station-ID plate with fillRect on every render, through a
    // save/setTransform/restore so a stale transform or alpha cannot weaken it.
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: '#000',
    globalAlpha: 1,
    imageSmoothingEnabled: false,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  )
  vi.stubGlobal('Image', MockImage)
  URL.createObjectURL = vi.fn(() => 'blob:mock')
  URL.revokeObjectURL = vi.fn()
  return ctx
}

/** Load a fake image through the file picker and wait for Send to enable. `bytes` is the picture's
 *  content (its identity for the remembered "already shows my callsign" tick); `name` its file name. */
async function loadPicture(bytes: number[] = [1, 2, 3], name = 'photo.png') {
  const input = document.querySelector('input[type=file]') as HTMLInputElement
  const file = new File([new Uint8Array(bytes)], name, { type: 'image/png' })
  fireEvent.change(input, { target: { files: [file] } })
  const send = (await screen.findByText('Send')) as HTMLButtonElement
  await waitFor(() => expect(send.disabled).toBe(false))
  return send
}

describe('SstvView TX panel', () => {
  beforeEach(() => {
    installCanvasStubs()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('Send is disabled until an image is loaded', async () => {
    render(<SstvView snap={snap} />)
    const send = (await screen.findByText('Send')) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    await loadPicture()
  })

  it('Send preflights Phone (followFreq false) then calls sstvSend with the mode dims + slug', async () => {
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    fireEvent.click(send)
    // 14.23 MHz → HF default is Scottie 1 (320×256).
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(setOperatingMode).toHaveBeenCalledWith('phone', false)
    // The fifth argument is #50's per-image affirmation, and its default is the load-bearing
    // half: an operator who never touched the checkbox gets the plate.
    expect(sstvSend).toHaveBeenCalledWith(expect.any(String), 320, 256, 'scottie1', false, [])
    // Phone preflight runs before the send.
    expect(setOperatingMode.mock.invocationCallOrder[0]).toBeLessThan(
      sstvSend.mock.invocationCallOrder[0],
    )
  })

  // ⭐ THE FM-SSTV FIELD REPORT (FTDX10 + IC-9700, 2026-08-12): "when I select preset
  // frequency 144.500 for SSTV it switches to FM, but as soon as I start TXing it switches to
  // USB-D." `set_operating_mode` treats EVERY call as entering a section, so it clears the
  // FM-channel hold — the only authority that makes a 144.500 preset (or a custom FM dial
  // picked here) command FM. Send was making that call one line before queueing the image,
  // wiping the hold, and the picture went out on an SSB submode.
  it('⭐ Send does not re-enter Phone when already there — that call wipes the FM hold', async () => {
    const inPhone = {
      ...snap,
      radio: { ...snap.radio, dialMhz: 144.5, band: '2m', sideband: 'FM', operatingMode: 'phone' },
    } as AppSnapshot
    render(<SstvView snap={inPhone} txPowerPct={40} />)
    const send = await loadPicture()
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(setOperatingMode).not.toHaveBeenCalled()
    // …and nothing ELSE about the send sequence changed: the drive is still applied, and
    // still before the send.
    expect(setRfPower).toHaveBeenCalledWith(0.4, true)
    expect(setRfPower.mock.invocationCallOrder[0]).toBeLessThan(
      sstvSend.mock.invocationCallOrder[0],
    )
  })

  it('…and still claims Phone when the operator is in another section', async () => {
    // The positive control for the skip above: the preflight is not dead, it is conditional.
    const inDigital = {
      ...snap,
      radio: { ...snap.radio, operatingMode: 'digital' },
    } as AppSnapshot
    render(<SstvView snap={inDigital} />)
    const send = await loadPicture()
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(setOperatingMode).toHaveBeenCalledWith('phone', false)
    expect(setOperatingMode.mock.invocationCallOrder[0]).toBeLessThan(
      sstvSend.mock.invocationCallOrder[0],
    )
  })

  // ---- The USB/FM pick, and the band floor under it ------------------------------------

  it('⭐ offers the FM pick on VHF — a custom FM dial had no way to be declared FM at all', async () => {
    const vhf = {
      ...snap,
      radio: { ...snap.radio, dialMhz: 146.55, band: '2m', sideband: 'FM' },
    } as AppSnapshot
    render(<SstvView snap={vhf} onSetFrequency={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('group', { name: 'Phone mode' })).toBeTruthy())
    expect(screen.getByRole('button', { name: 'FM' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'USB' })).toBeTruthy()
  })

  it('⭐ and hides it below 29 MHz, where the app deliberately refuses to command FM', async () => {
    // `fm_does_not_follow_the_operator_down_to_hf`: nothing commands FM under 29 MHz, so an FM
    // button on 20 m would latch (the toggle reads back `radio.sideband`, which the pick
    // writes) while the radio stayed in USB — a control that looks like it worked and did not.
    render(<SstvView snap={snap} onSetFrequency={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /^Band channel preset/ })).toBeTruthy())
    expect(screen.queryByRole('group', { name: 'Phone mode' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'FM' })).toBeNull()
  })

  // ---- Settings ▸ Digital ▸ SSTV — the default mode and the default drive -------------

  it('the Settings default mode outranks the band-aware pick, and Send uses it', async () => {
    render(<SstvView snap={snap} txModeDefault="martin1" />)
    const modeSelect = screen.getByLabelText('SSTV transmit mode') as HTMLSelectElement
    await waitFor(() => expect(modeSelect.value).toBe('martin1'))
    const send = await loadPicture()
    fireEvent.click(send)
    await waitFor(() =>
      expect(sstvSend).toHaveBeenCalledWith(expect.any(String), 320, 256, 'martin1', false, []),
    )
  })

  it('⭐ switching the Settings default back to Automatic releases the band-aware latch', async () => {
    // The latch that holds the band-aware effect off is a ref. Latching it on a real default
    // and never clearing it made "Automatic" silently dead for the rest of the session — the
    // picker would sit on the old mode however the dial moved.
    const { rerender } = render(<SstvView snap={snap} txModeDefault="martin1" />)
    const modeSelect = screen.getByLabelText('SSTV transmit mode') as HTMLSelectElement
    await waitFor(() => expect(modeSelect.value).toBe('martin1'))

    rerender(<SstvView snap={snap} txModeDefault="auto" />)
    // Released: the next dial change follows the band again (14.23 → 145.8 is 2 m → PD-120).
    const vhf = { ...snap, radio: { ...snap.radio, dialMhz: 145.8 } } as AppSnapshot
    rerender(<SstvView snap={vhf} txModeDefault="auto" />)
    await waitFor(() => expect(modeSelect.value).toBe('pd120'))
  })

  it('the Settings drive is applied at Send, after the Phone preflight', async () => {
    render(<SstvView snap={snap} txPowerPct={40} />)
    const send = await loadPicture()
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(setRfPower).toHaveBeenCalledWith(0.4, true)
    // AFTER set_operating_mode (which re-applies the mode's power ceiling), BEFORE the send.
    expect(setOperatingMode.mock.invocationCallOrder[0]).toBeLessThan(
      setRfPower.mock.invocationCallOrder[0],
    )
    expect(setRfPower.mock.invocationCallOrder[0]).toBeLessThan(
      sstvSend.mock.invocationCallOrder[0],
    )
  })

  it('⭐ with no Settings drive set, Send never touches the rig’s power', async () => {
    // The regression that matters: blank must be bit-identical to the shipped behaviour, or
    // every operator who ignores this field has their power moved by an upgrade.
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(setRfPower).not.toHaveBeenCalled()
  })

  it('a drag of the power slider wins over the Settings drive for the rest of the session', async () => {
    render(<SstvView snap={snap} txPowerPct={40} />)
    const slider = screen.getByLabelText('RF power') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '25' } })
    expect(setRfPower).toHaveBeenCalledWith(0.25)
    setRfPower.mockClear()
    const send = await loadPicture()
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(setRfPower).not.toHaveBeenCalled()
  })

  // #FSK-ID — the key-down time this screen quotes is what an operator checks against
  // their TX watchdog before pressing Send, so it has to include the callsign burst when
  // the burst is switched on. Quoting the picture alone would be about a second short.
  it('the key-down time grows when the callsign burst is switched on', async () => {
    const clock = () =>
      (document.querySelector('.sstv-tx-name') as HTMLElement | null)?.textContent ?? ''
    const { unmount } = render(<SstvView snap={snap} />)
    await loadPicture()
    const without = clock()
    expect(without, 'the composer should quote a key-down time').toMatch(/key-down/)
    unmount()
    cleanup()

    render(<SstvView snap={snap} txFskId />)
    await loadPicture()
    const with_ = clock()
    expect(with_).toMatch(/key-down/)
    expect(
      with_,
      'with the burst on, the quoted key-down time must not be the picture alone',
    ).not.toBe(without)
  })

  it('changing the mode re-crops to the new dimensions', async () => {
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    const modeSelect = screen.getByLabelText('SSTV transmit mode') as HTMLSelectElement
    fireEvent.change(modeSelect, { target: { value: 'pd120' } })
    fireEvent.click(send)
    // PD-120 is 640×496 — the re-crop packed the new size.
    await waitFor(() =>
      expect(sstvSend).toHaveBeenCalledWith(expect.any(String), 640, 496, 'pd120', false, []),
    )
  })


  // #50 (akhepcat): a pre-made QSO card already shows the call; the plate would cover art to
  // repeat it. The affirmation is PER-IMAGE — the danger designed against is a sticky opt-out
  // carrying one picture's affirmation onto the next, which may identify nobody. Since #456 it is
  // REMEMBERED for the same picture (by the hash of its bytes), and only for it.
  it('the affirmation sends without the plate, for THIS image', async () => {
    localStorage.clear()
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    fireEvent.click(screen.getByLabelText(/already shows my callsign/i))
    fireEvent.click(send)
    await waitFor(() =>
      expect(sstvSend).toHaveBeenCalledWith(expect.any(String), 320, 256, 'scottie1', true, []),
    )
    // And the caption stops claiming a burn-in that is not happening.
    expect(screen.getByText(/you've said it's already in the picture/i)).toBeTruthy()
  })

  it('loading another image RESETS the affirmation', async () => {
    localStorage.clear()
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    fireEvent.click(screen.getByLabelText(/already shows my callsign/i))
    // A second, DIFFERENT picture arrives — the first picture's affirmation says nothing about it.
    await loadPicture([9, 8, 7, 6])
    await waitFor(() => expect((screen.getByLabelText(/already shows my callsign/i) as HTMLInputElement).checked).toBe(false))
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    const last = sstvSend.mock.calls[sstvSend.mock.calls.length - 1]
    expect(last[4], 'an affirmation must never outlive its image').toBe(false)
  })

  // #456: the operator's QSO cards are the same few pictures, loaded again and again. Ticked once, a
  // card comes back ticked — keyed by its CONTENT, so a different picture under the same name, or a
  // picture this browser cannot hash, still starts unticked.
  const idBox = () => screen.getByLabelText(/already shows my callsign/i) as HTMLInputElement
  it('the SAME picture loaded again comes back ticked, under any name, and sends without the plate', async () => {
    localStorage.clear()
    const { unmount } = render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'qso-card.png')
    expect(idBox().checked, 'a picture never ticked starts unticked').toBe(false)
    fireEvent.click(idBox())
    unmount()
    // A new session of the view (the next QSO), the same card picked from somewhere else.
    render(<SstvView snap={snap} />)
    const send = await loadPicture([4, 4, 4, 4], 'copy of my card.png')
    await waitFor(() => expect(idBox().checked, 'the same picture lost its tick').toBe(true))
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4], 'the remembered tick did not reach the transmitter').toBe(true)
  })

  it('a DIFFERENT picture under the same name starts unticked and gets the plate', async () => {
    localStorage.clear()
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'qso-card.png')
    fireEvent.click(idBox())
    // Yesterday's card overwritten with today's: same name, different picture.
    const send = await loadPicture([5, 5, 5, 5], 'qso-card.png')
    await waitFor(() => expect(idBox().checked).toBe(false))
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4], 'a name carried one picture’s tick onto another').toBe(false)
  })

  it('unticking forgets: the picture comes back unticked the next time', async () => {
    localStorage.clear()
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4])
    fireEvent.click(idBox())
    fireEvent.click(idBox())
    expect(idBox().checked).toBe(false)
    await loadPicture([7, 7])
    await loadPicture([4, 4, 4, 4])
    await waitFor(() => expect(screen.getByText(/photo\.png/)).toBeTruthy())
    expect(idBox().checked, 'an untick was not remembered').toBe(false)
  })

  // A SUPERSEDED LOAD COMMITS NOTHING, and the tick is SET at commit, never only switched on. Picture A
  // (unticked, slow to hash) is picked, then card B (remembered, fast); B lands ticked; then A finishes.
  // Before the generation guard A landed on screen under B's tick and went out with no plate.
  const pick = (bytes: number[], name: string) => {
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File([new Uint8Array(bytes)], name, { type: 'image/png' })] } })
  }
  it('RACE: a slow picture that was superseded never lands, and never under another picture’s tick', async () => {
    localStorage.clear()
    const real = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    vi.stubGlobal('crypto', {
      subtle: {
        digest: async (alg: AlgorithmIdentifier, data: ArrayBuffer) => {
          if (data.byteLength === 5) await gate
          return real(alg, data)
        },
      },
    })
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    pick([1, 2, 3, 4, 5], 'unidentified.png') // slow hash
    await new Promise((r) => setTimeout(r, 20))
    pick([4, 4, 4, 4], 'card.png') // fast, remembered
    await waitFor(() => expect(idBox().checked).toBe(true))
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/unidentified\.png/), 'a superseded load committed its picture').toBeNull()
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    // What goes out is the card, with the card's own tick.
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4]).toBe(true)
  })

  it('RACE, the other order: the newest picture is unticked, so the box is unticked whatever landed before', async () => {
    localStorage.clear()
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    pick([4, 4, 4, 4], 'card.png') // remembered…
    pick([6, 6, 6], 'unidentified.png') // …superseded at once by an unticked picture
    await waitFor(() => expect(screen.getByText(/unidentified\.png/)).toBeTruthy())
    await new Promise((r) => setTimeout(r, 50))
    expect(idBox().checked).toBe(false)
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4], 'an unidentified picture went out with no plate').toBe(false)
  })

  it('CALLSIGN: a card ticked under one station call does not come back ticked under another', async () => {
    localStorage.clear()
    const { unmount } = render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    unmount()
    render(<SstvView snap={{ ...snap, mycall: 'W1AW' } as typeof snap} />)
    const send = await loadPicture([4, 4, 4, 4], 'card.png')
    await new Promise((r) => setTimeout(r, 50))
    expect(idBox().checked, 'ticked for KD9TAW, now on the air as W1AW without a plate').toBe(false)
    fireEvent.click(send)
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4]).toBe(false)
  })

  it('CALLSIGN, mid-session: switching to a profile with another call unticks the loaded card, and back re-ticks it', async () => {
    localStorage.clear()
    const { rerender } = render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    rerender(<SstvView snap={{ ...snap, mycall: 'W1AW' } as typeof snap} />)
    await waitFor(() => expect(idBox().checked, 'the card kept KD9TAW’s tick under W1AW').toBe(false))
    rerender(<SstvView snap={snap} />)
    await waitFor(() => expect(idBox().checked).toBe(true))
  })


  // RACES AROUND THE TICK (review 2). The commit-time FALSE is what these pin: a tick clicked, or re-read for
  // a call switch, while a newer picture is still loading must not ride onto that picture when it lands.
  const rv2Gate = () => {
    const real = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    vi.stubGlobal('crypto', {
      subtle: {
        digest: async (alg: AlgorithmIdentifier, data: ArrayBuffer) => {
          if (data.byteLength === 5) await gate
          return real(alg, data)
        },
      },
    })
    return () => release()
  }
  it('RV2-A: tick clicked while a newer picture is still loading never rides onto it', async () => {
    localStorage.clear()
    const release = rv2Gate()
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    pick([1, 2, 3, 4, 5], 'unidentified.png') // slow hash
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.click(idBox()) // operator ticks while A loads
    expect(idBox().checked).toBe(true)
    release()
    await waitFor(() => expect(screen.getByText(/unidentified\.png/)).toBeTruthy())
    await new Promise((r) => setTimeout(r, 30))
    expect(idBox().checked).toBe(false)
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4]).toBe(false)
  })
  it('RV2-B: a call switch while a newer picture loads re-ticks the OLD key; the new picture still lands unticked', async () => {
    localStorage.clear()
    const release = rv2Gate()
    const { rerender } = render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    pick([1, 2, 3, 4, 5], 'unidentified.png')
    await new Promise((r) => setTimeout(r, 20))
    rerender(<SstvView snap={{ ...snap, mycall: 'W1AW' } as typeof snap} />)
    await new Promise((r) => setTimeout(r, 10))
    rerender(<SstvView snap={snap} />)
    await waitFor(() => expect(idBox().checked).toBe(true)) // re-read for the old (still shown) card
    release()
    await waitFor(() => expect(screen.getByText(/unidentified\.png/)).toBeTruthy())
    await new Promise((r) => setTimeout(r, 30))
    expect(idBox().checked).toBe(false)
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4]).toBe(false)
  })
  it('RV2-C: a refused pick mid-race supersedes the slow load and leaves the box unticked', async () => {
    localStorage.clear()
    const release = rv2Gate()
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    pick([1, 2, 3, 4, 5], 'unidentified.png')
    await new Promise((r) => setTimeout(r, 20))
    pick([0x49, 0x49, 0x2a, 0x00, 0, 0, 0, 0], 'scan.tif') // refused
    await new Promise((r) => setTimeout(r, 30))
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/unidentified\.png/)).toBeNull()
    expect(idBox().checked).toBe(false)
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4]).toBe(false)
  })
  it('RV2-D: same picture picked twice back to back lands once, ticked from memory', async () => {
    localStorage.clear()
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    await loadPicture([7, 7, 7], 'other.png')
    expect(idBox().checked).toBe(false)
    pick([4, 4, 4, 4], 'a.png')
    pick([4, 4, 4, 4], 'b.png')
    await waitFor(() => expect(screen.getByText(/b\.png/)).toBeTruthy())
    await waitFor(() => expect(idBox().checked).toBe(true))
    expect(screen.queryByText(/a\.png/)).toBeNull()
  })
  it('RV2-E: the affirmation that travels is the one of the CLICK, not of a card that landed during the send', async () => {
    localStorage.clear()
    let releaseMode!: () => void
    const modeGate = new Promise<void>((r) => (releaseMode = r))
    setOperatingMode.mockImplementation(async () => {
      await modeGate
      return snap
    })
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4], 'card.png')
    fireEvent.click(idBox())
    const send = await loadPicture([7, 7, 7], 'unticked.png') // unticked: its packed pixels carry the plate
    expect(idBox().checked).toBe(false)
    fireEvent.click(send)
    await new Promise((r) => setTimeout(r, 20))
    pick([4, 4, 4, 4], 'card.png') // a remembered card lands while the send is in its awaits
    await waitFor(() => expect(idBox().checked).toBe(true))
    releaseMode()
    await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    expect(sstvSend.mock.calls[sstvSend.mock.calls.length - 1][4], 'the unticked picture went out under the card’s tick').toBe(false)
  })

  it('where the browser cannot hash a picture, nothing is remembered and every load starts unticked', async () => {
    localStorage.clear()
    vi.stubGlobal('crypto', {})
    render(<SstvView snap={snap} />)
    await loadPicture([4, 4, 4, 4])
    fireEvent.click(idBox())
    await loadPicture([7, 7])
    await loadPicture([4, 4, 4, 4])
    await waitFor(() => expect(screen.getByText(/photo\.png/)).toBeTruthy())
    expect(idBox().checked, 'remembered with no key: the failure direction must be "ask again"').toBe(false)
  })

  // ---------------------------------------------------------------------------
  // ⭐ STATION IDENTIFICATION. SSTV transmit used to carry NONE — no burned-in
  // overlay, no CW ident, and the FSK ID is decode-only. The remedy is a callsign
  // burned into the picture (§97.119(b)(4): the call may go out "by an image
  // emission … when all or part of the communications are transmitted in the same
  // image emission"), which makes the callsign a TX GATE rather than a preference.
  //
  // These guards cover the VIEW's half — that the gate exists and that the ident is
  // stated. That the burned-in call is actually LEGIBLE after the mode's demodulator
  // has had it is a different question and is proved where the pixels are:
  // `crates/tempo-sstv/tests/id_legibility.rs` encodes the plate, decodes it with the
  // real decoder and reads the callsign back, for 15 of the 17 transmit modes at three
  // SNRs.
  // ---------------------------------------------------------------------------

  it('⭐ refuses to transmit with no callsign set — the picture IS the identification', async () => {
    const noCall = { ...snap, mycall: '' } as unknown as AppSnapshot
    render(<SstvView snap={noCall} />)
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    const file = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    const send = (await screen.findByText('Send')) as HTMLButtonElement
    // A picture IS loaded — the composer says so — and Send is still refused.
    await waitFor(() => expect(screen.getByText(/photo\.png/)).toBeTruthy())
    expect(send.disabled).toBe(true)
    expect(send.title).toMatch(/callsign/i)
    fireEvent.click(send)
    expect(sstvSend).not.toHaveBeenCalled()
    // And it says why, where the operator is looking, rather than only in a tooltip.
    expect(screen.getByText(/No callsign set/i)).toBeTruthy()
  })

  it('names the callsign it is burning in, and where', async () => {
    render(<SstvView snap={snap} />)
    await loadPicture()
    expect(screen.getByText(/KD9TAW burned in/)).toBeTruthy()
  })

  it('tells the operator how long the rig will be keyed before they key it', async () => {
    // A 290 s PTT hold is an expensive place to discover a bad crop, and the airtime
    // is the exact encoder figure (sstv-modes.test.ts pins it against tx_duration_secs).
    render(<SstvView snap={snap} />)
    await loadPicture()
    expect(screen.getByText(/1:51 key-down/)).toBeTruthy()
    const modeSelect = screen.getByLabelText('SSTV transmit mode') as HTMLSelectElement
    fireEvent.change(modeSelect, { target: { value: 'pd290' } })
    await waitFor(() => expect(screen.getByText(/4:50 key-down/)).toBeTruthy())
  })

  it('⭐ refuses an iPhone HEIC BY NAME, and keeps the picture already loaded', async () => {
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    // ISO-BMFF `ftyp` box with the `heic` brand — recognised from the bytes, so a HEIC
    // renamed .jpg is caught too.
    const heic = new Uint8Array(16)
    heic.set([0, 0, 0, 0x10], 0)
    heic.set([...'ftyp'].map((c) => c.charCodeAt(0)), 4)
    heic.set([...'heic'].map((c) => c.charCodeAt(0)), 8)
    fireEvent.change(input, {
      target: { files: [new File([heic], 'IMG_0001.HEIC', { type: 'image/heic' })] },
    })
    // The message names the format AND the operator's fix, not "could not load".
    await waitFor(() => expect(screen.getByText(/Most Compatible/)).toBeTruthy())
    // The previously loaded picture and its crop survive the refusal.
    expect(send.disabled).toBe(false)
    expect(screen.getByText(/photo\.png/)).toBeTruthy()
  })

  it('warns, but does not refuse, when the picture is smaller than the raster', async () => {
    // The stubbed source is 120×90; Scottie 1 is 320×256. A webcam grab is a legitimate
    // thing to send and every other SSTV program enlarges it — so this is a badge that
    // survives to Send time, not a refusal.
    render(<SstvView snap={snap} />)
    const send = await loadPicture()
    expect(screen.getByText(/enlarged and look soft/)).toBeTruthy()
    expect(send.disabled).toBe(false)
  })

  it('Send is disabled and Stop enabled while sending; Stop calls sstvStop', async () => {
    getSstvState.mockResolvedValue({ ...IDLE, sending: true, txMode: 'Scottie 1' })
    render(<SstvView snap={snap} />)
    const send = (await screen.findByText('Send')) as HTMLButtonElement
    const stop = screen.getByText('Stop') as HTMLButtonElement
    await waitFor(() => expect(stop.disabled).toBe(false))
    // No image loaded AND sending → Send stays disabled.
    expect(send.disabled).toBe(true)
    fireEvent.click(stop)
    expect(sstvStop).toHaveBeenCalled()
  })

  it('renders the TX progress bar from txProgress / elapsed / total', async () => {
    getSstvState.mockResolvedValue({
      ...IDLE,
      sending: true,
      txMode: 'Scottie 1',
      txProgress: 0.37,
      txElapsedSecs: 68,
      txTotalSecs: 180,
    })
    render(<SstvView snap={snap} />)
    const bar = await waitFor(() => {
      const el = document.querySelector('[role=progressbar]')
      if (!el) throw new Error('no progressbar yet')
      return el
    })
    expect(bar.getAttribute('aria-valuenow')).toBe('37')
    // 180 − 68 = 112 s = 1:52 remaining.
    expect(screen.getByText('TX — Scottie 1 · 1:52 remaining')).toBeTruthy()
  })
  // ⭐ THE ISS 145.800 GUARD, end to end through a REAL dialog.
  //
  // This guard and Prove TX were the last two `window.confirm` calls in the app, held back when
  // the other twelve were converted because both are transmit-path and moving them is a
  // TX-behaviour change needing sign-off (operator sign-off 2026-09-18). `window.confirm` is
  // INERT in this webview — wry implements no `runJavaScriptConfirmPanel`, so it shows nothing and
  // returns false — which means for 32 days on macOS **SSTV could not be sent on 145.800 at all**.
  //
  // It failed CLOSED, so the ISS downlink was never transmitted on by accident: the loss was the
  // sanctioned ARISS uplink case, not the protection. Both halves are asserted here, because
  // `confirm.tsx`'s own header records that the original bug survived precisely because none of
  // the converted paths had any coverage — "a guard nothing exercises cannot fail".
  describe('the ISS 145.800 guard', () => {
    const issSnap = { ...snap, radio: { ...snap.radio, dialMhz: 145.8 } } as AppSnapshot

    it('asks before transmitting on the ISS downlink, and sends when agreed', async () => {
      render(
        <>
          <SstvView snap={issSnap} />
          <ConfirmHost />
        </>,
      )
      const send = await loadPicture()
      fireEvent.click(send)

      // The dialog is REAL — this is the half that was dead on macOS.
      await screen.findByText(/145\.800 MHz is the ISS SSTV downlink/i)
      expect(sstvSend).not.toHaveBeenCalled() // nothing is queued on the ASK

      // Scope to the dialog: `getByRole` takes no `selector` option (see SetupHealth.provetx).
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send' }))
      await waitFor(() => expect(sstvSend).toHaveBeenCalled())
    })

    it('sends nothing when the operator declines', async () => {
      render(
        <>
          <SstvView snap={issSnap} />
          <ConfirmHost />
        </>,
      )
      const send = await loadPicture()
      fireEvent.click(send)
      await screen.findByText(/145\.800 MHz is the ISS SSTV downlink/i)
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await waitFor(() =>
        expect(screen.queryByText(/is the ISS SSTV downlink/i)).toBeNull(),
      )
      expect(sstvSend).not.toHaveBeenCalled()
    })

    // ⛔ FAIL CLOSED: with no host mounted `confirmDialog` resolves false, so a missing dialog can
    // never become an unconsented transmission on the downlink. That default is what made this a
    // useless button rather than a dangerous one for 32 days.
    it('sends nothing on the downlink when no dialog host is mounted', async () => {
      render(<SstvView snap={issSnap} />)
      const send = await loadPicture()
      fireEvent.click(send)
      await new Promise((r) => setTimeout(r, 20))
      expect(sstvSend).not.toHaveBeenCalled()
    })

    // The ISS's 70 cm SSTV downlink (437.550, the October 2026 RS0ISS event) is guarded the same
    // way, and the prompt names THAT frequency, not 145.800.
    it('asks before transmitting on the ISS 70 cm downlink too', async () => {
      const uhf = { ...snap, radio: { ...snap.radio, dialMhz: 437.55 } } as AppSnapshot
      render(
        <>
          <SstvView snap={uhf} />
          <ConfirmHost />
        </>,
      )
      const send = await loadPicture()
      fireEvent.click(send)
      await screen.findByText(/437\.550 MHz is the ISS SSTV downlink/i)
      expect(sstvSend).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await new Promise((r) => setTimeout(r, 20))
      expect(sstvSend).not.toHaveBeenCalled()
    })

    // A Satellites hold steers the 70 cm dial up to ~±11.2 kHz off 437.550 near AOS/LOS, past the
    // 2 m guard's 10 kHz: the guard must still ask there.
    it('asks on a Doppler-steered 70 cm dial near AOS (437.561)', async () => {
      const aos = { ...snap, radio: { ...snap.radio, dialMhz: 437.561 } } as AppSnapshot
      render(
        <>
          <SstvView snap={aos} />
          <ConfirmHost />
        </>,
      )
      const send = await loadPicture()
      fireEvent.click(send)
      await screen.findByText(/437\.550 MHz is the ISS SSTV downlink/i)
      expect(sstvSend).not.toHaveBeenCalled()
    })

    // CONTROL: off the downlink the guard must not fire at all, or "it asked" would prove nothing.
    it('does not ask when the dial is nowhere near 145.800', async () => {
      render(
        <>
          <SstvView snap={snap} />
          <ConfirmHost />
        </>,
      )
      const send = await loadPicture()
      fireEvent.click(send)
      await waitFor(() => expect(sstvSend).toHaveBeenCalled())
      expect(screen.queryByText(/is the ISS SSTV downlink/i)).toBeNull()
    })
  })
})

// #130 — the gallery pane reveals the folder the received pictures are saved in. There were Reveal
// buttons for the diagnostic log, ALL.TXT and the recordings, and none for the one folder an SSTV
// operator most needs to find.
describe('#130 SSTV gallery Reveal in folder', () => {
  it('the gallery pane head offers Reveal, and it opens the gallery folder', async () => {
    const reveal = api.revealSstvGallery as unknown as ReturnType<typeof vi.fn>
    render(<SstvView snap={snap} />)
    const gallery = await screen.findByRole('region', { name: 'Gallery' })
    const btn = gallery.querySelector('.pane-head button[title]') as HTMLButtonElement | null
    const byName = screen.getByRole('button', { name: EN['sstv.gallery.reveal.label'] })
    expect(byName.closest('.pane-head')).not.toBeNull()
    expect(btn).not.toBeNull()
    fireEvent.click(byName)
    await waitFor(() => expect(reveal).toHaveBeenCalledTimes(1))
  })

  it('from afar the pane head saves the station’s pictures here instead, and never reveals', async () => {
    const reveal = api.revealSstvGallery as unknown as ReturnType<typeof vi.fn>
    const list = api.shackFileList as unknown as ReturnType<typeof vi.fn>
    reveal.mockClear()
    setRemoteStation(true)
    try {
      render(<SstvView snap={snap} />)
      const gallery = await screen.findByRole('region', { name: 'Gallery' })
      expect(screen.queryByRole('button', { name: EN['sstv.gallery.reveal.label'] })).toBeNull()
      const save = screen.getByRole('button', { name: EN['remote.stationFiles.list.label'] })
      expect(save.closest('.pane-head')).not.toBeNull()
      expect(gallery.contains(save)).toBe(true)
      fireEvent.click(save)
      await waitFor(() => expect(list).toHaveBeenCalledWith('sstv'))
      expect(reveal).not.toHaveBeenCalled()
    } finally {
      setRemoteStation(false)
    }
  })
})


// #202 — MANUAL RECEIVE START. Tuning into a picture already in progress, or one whose
// VIS header was lost to a burst of noise, used to leave the operator watching a
// waterfall while a picture went by. They can now name the mode and start the decode.
//
// The point of testing the WIRING and not just the presence: the mode the operator
// picked has to be the mode that reaches the backend. Nothing infers it — a decode with
// no header has no way to know, and inferring it is precisely what was reverted in
// August — so a control that always sent the default would be silently useless.
describe('#202 manual SSTV receive start', () => {
  it('sends the mode the operator picked, and offers every mode the decoder handles', async () => {
    const manual = api.sstvManualRx as unknown as ReturnType<typeof vi.fn>
    manual.mockReset().mockResolvedValue({ ...IDLE, armed: true })
    render(<SstvView snap={snap} />)

    const picker = (await screen.findByLabelText(
      EN['sstv.manualRx.mode.aria'],
    )) as HTMLSelectElement
    // Receive-only modes are offered here and nowhere else: Pasokon P7 is too long an
    // over for Nexus to key, but there is nothing odd about RECEIVING one.
    const slugs = Array.from(picker.querySelectorAll('option')).map((o) => o.value)
    expect(slugs).toContain('p7')
    expect(slugs).toContain('w2180')
    expect(slugs).toContain('scottie1')

    fireEvent.change(picker, { target: { value: 'martin1' } })
    fireEvent.click(screen.getByRole('button', { name: EN['sstv.manualRx.start.label'] }))
    await waitFor(() => expect(manual).toHaveBeenCalledWith('martin1'))
  })

  it('sits in the header, outside every removable pane, and is not a transmit control', async () => {
    render(<SstvView snap={snap} />)
    const start = await screen.findByRole('button', { name: EN['sstv.manualRx.start.label'] })
    // In the header beside Arm — a receiver control, like Arm. THE STOP LINE does not
    // reach it (it starts a decode, never a transmission), and the header carries no ⊞
    // id at all, so no pane tick can take it away.
    expect(start.closest('.cockpit-header')).not.toBeNull()
    expect(start.closest('.cockpit-panes')).toBeNull()
    expect(start.closest('.sstv-tx-bar')).toBeNull()
  })
})

// THE PICTURE VIEWER — clicking a gallery thumbnail used to do nothing at all, which is the
// bug the operator and a user both reported: the gallery offered delete, edit-and-resend and
// Reveal in folder, so looking at a picture that had just arrived meant leaving Nexus.
describe('the gallery opens a received picture in its own window', () => {
  const entry = {
    path: '/g/img-004-martin1.png',
    mode: 'Martin 1',
    finishedUtc: '2026-09-15T13:00:00Z',
    freqMhz: 14.23,
    lines: 256,
    fskId: 'W1AW',
  }

  it('clicking the picture points the viewer at THAT picture and opens the window', async () => {
    const open = api.openPanelWindow as unknown as ReturnType<typeof vi.fn>
    open.mockClear()
    localStorage.removeItem(SSTV_VIEWER_PATH_KEY)
    getSstvState.mockResolvedValue({ ...IDLE, gallery: [entry] })
    render(<SstvView snap={snap} />)
    const btn = await screen.findByRole('button', {
      name: /Open the Martin 1 picture received 2026-09-15 13:00Z/i,
    })
    fireEvent.click(btn)
    // BOTH halves matter: a window that opened on the wrong picture would still "work".
    expect(localStorage.getItem(SSTV_VIEWER_PATH_KEY)).toBe(entry.path)
    expect(open).toHaveBeenCalledWith(SSTV_VIEWER_PANEL)
  })

  it('the delete and edit buttons are still their own controls, not the picture', async () => {
    getSstvState.mockResolvedValue({ ...IDLE, gallery: [entry] })
    render(<SstvView snap={snap} />)
    const open = await screen.findByRole('button', { name: /Open the Martin 1 picture/i })
    const del = screen.getByRole('button', { name: /Delete the Martin 1 image/i })
    // A <button> inside a <button> is invalid and would swallow the delete click; the two
    // are siblings under the figure, which is why the open affordance wraps the IMAGE only.
    expect(del.closest('button')).toBe(del)
    expect(open.contains(del)).toBe(false)
  })


})
