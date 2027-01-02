// ⚠️ THIS FILE IS ON THE **PARTIAL** LIST (i18n/hardcoded-strings.test.ts), and for one
// reason only: the transmit dock's STOP button — SSTV's stop-line census, found by
// accessible name by components/stop-line.test.tsx — is still written in English here, with
// its tooltip, the sentence it announces, and the bar's own accessible name. Those move in
// the transmit-path batch, with the stop-line sweeps re-run. Everything else is in the
// catalog under `sstv.*`; the mode names, rasters, key-down seconds, VIS codes, dial
// readings, callsigns, FSK IDs and the picture's own painted text are invariant tokens and
// stay in the code.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { confirmDialog } from '../confirm'
import type { AppSnapshot, BandChannel, SstvGalleryEntry, SstvHealth, SstvState } from '../types'
import { isOnAir } from '../types'
import { Waterfall } from './Waterfall'
import { RfScopePane } from './RfScopePane'
import { CockpitDial, CockpitHeader, CockpitPower, type CockpitHeaderPower } from './CockpitHeader'
import { BoardFrame } from '../features/boards/BoardFrame'
import { tabInBack } from '../features/boards/boardTabs'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { DigitalFrameProvider, type DigitalFramePanes } from '../features/widgets/digital/digitalFrame'
import { SSTV_BOARD, digitalBoardShown, digitalTabLabel, renderDigitalWidget } from '../features/widgets/digital/digitalBoards'
import { DigitalStrip } from './DigitalStrip'
import { DigitalBoardTools, DigitalLine, useDigitalBoardInUse } from './digitalScreen'
import { useHeadFill, withHeadFill } from './ftScreen'
import { CockpitTxStrip } from './CockpitTxStrip'
import { TxAlarmBanner } from './TxAlarmBanner'
import { TxMeters, TxMetersPane, TX_METERS_PANE_WEIGHT } from './TxMeters'
import { useCompactChrome } from '../features/compactChrome'
import { FrequencyControl } from './FrequencyControl'
import { RotorStrip } from './RotorStrip'
import { rotorPointAt } from './rotorPointAt'
import { PanelsMenu } from './PanelsMenu'
import { CockpitPaneFrame } from './panes/CockpitPaneFrame'
import { PaneSeam } from './PaneSeam'
import { useRegionCols } from '../useRegionCols'
import { idInImageRemembered, pictureKey, rememberIdInImage } from '../features/sstvIdInImage'
import { SSTV_STAGE_SPLIT_MAX, SSTV_STAGE_SPLIT_MIN } from '../features/paneSeam'
import { panelHost } from '../features/panelHost'
import { sstvImageWidth } from '../sstvScale'
import { readExifOrientation, readIntrinsicSize, sniffImageKind, type ImageKind } from '../sstvExif'
import { effectiveOrientation, orientTransform, probeDecoderAppliesOrientation } from '../sstvOrient'
import {
  CENTRE,
  cropWindow,
  dragCentre,
  freeAxis,
  isExactFit,
  isUpscale,
  nudgeCentre,
  type CropCentre,
} from '../sstvCrop'
import { halvingChain } from '../sstvResample'
import { drawIdPlate, normalizeCall } from '../sstvIdOverlay'
import { DEFAULT_INSET_CORNER, drawInset, type InsetCorner } from '../sstvInset'
import {
  OVERLAY_COLORS,
  colorCss,
  drawOverlays,
  hitTest,
  moveItem,
  newOverlayId,
  overlayRect,
  preset73,
  presetCq,
  presetExchange,
  presetReply,
  type OverlayItem,
  type BannerMeasure,
} from '../sstvOverlay'
import { normalizeOverlayText } from '../sstvOverlayFont'
import { ExchangeFill } from './ExchangeFill'
import { SSTV_PANEL_IDS, SSTV_PANELS, type SstvPanelId, type PanelLayoutApi } from '../features/panelState'
import { setViewerPicture, SSTV_VIEWER_PANEL } from './SstvViewer'
import {
  atuBypass,
  atuTune,
  getLicensedBandPlan,
  getSstvState,
  haltTx,
  setOperatingMode,
  setRfPower,
  setTune,
  revealSstvGallery,
  openPanelWindow,
  sstvArm,
  sstvManualRx,
  sstvAutoArm,
  sstvDeleteImage,
  sstvDeleteImages,
  sstvSend,
  sstvStop,
} from '../api'
import { bandLabelForMhz, sidebandForQsy } from '../band'
import { announce } from '../announce'
import { toastRefusal, txOtherDialWords } from '../features/txOtherDial'
import { pushToast, withErrorToast } from '../toast'
import { drivesAnotherStation } from '../features/durableStore'
import { showWhenDriving } from '../features/drivingRefusal'
import { stationPictureBytes, useStationPicture } from '../features/shackFiles'
import { ShackFilesSave } from './ShackFilesSave'
import { pollSingleFlight } from '../singleFlight'
import { t } from '../i18n'
// The 17 transmittable modes, their rasters and their exact key-down seconds. A pure
// module because Settings ▸ SSTV picks the DEFAULT mode from the same rows —
// see its header for why that is not a second hand-written table.
import { fskIdSeconds, MODE_BY_SLUG, SSTV_RX_MODES, SSTV_TX_MODES, TX_MODE_GROUPS } from '../sstvModes'

/** What the file picker offers. The magic-number sniff is what actually decides — an
 *  iPhone HEIC renamed `.jpg` has to be caught by its bytes — but the picker should
 *  not show the operator files it is going to refuse. */
const TX_ACCEPT =
  'image/jpeg,image/png,image/webp,image/bmp,image/gif,.jpg,.jpeg,.png,.webp,.bmp,.gif'

/** The words this view PAINTS INTO the picture, and the callsign stand-in it uses before the
 *  operator has set one. They go on the air and the crisp ident font has to be able to draw
 *  them, so they are invariant tokens, not prose. */
const CQ_PRESET = 'CQ'
const SEVENTY_THREE_PRESET = '73'
const MYCALL = 'MYCALL'
const DEFAULT_OVERLAY_TEXT = 'TEXT'

/** The mode's own name, the direction plate the badge prints while transmitting, and the
 *  unit the gallery stamps a dial reading with — technical tokens, all three. */
const SSTV = 'SSTV'
const TX_PLATE = 'TX'
const MHZ = 'MHz'

/** Refuse above this many megapixels. The limit is the DECODED buffer, not the file:
 *  80 MP is ~320 MB of RGBA, which is what actually exhausts the webview. A 100 MB
 *  progressive JPEG may be 8000×6000 and a 100 MB BMP 6000×5000 — same file size,
 *  very different cost — so file size is not consulted anywhere. */
const MAX_MEGAPIXELS = 80

/** Header bytes read for the magic sniff, the EXIF walk and the SOF/IHDR dimensions.
 *  Generous enough to clear an EXIF block carrying a full-size thumbnail, and read
 *  through `Blob.slice` so a 100 MB file never lands in memory to be refused. */
const HEADER_BYTES = 262_144

/**
 * A named refusal for a format we positively identified and cannot decode, or null to
 * go ahead and try.
 *
 * ⚠️ `unknown` DELIBERATELY FALLS THROUGH TO THE DECODE. The sniff table cannot
 * enumerate every image a webview can decode, and refusing on "I don't recognise the
 * first twelve bytes" would reject working pictures. Positive identification refuses;
 * absence of identification defers to the decoder, which then gives the honest answer.
 */
function refusalFor(kind: ImageKind): string | null {
  switch (kind) {
    case 'heic':
      return t('sstv.refuse.heic')
    case 'avif':
      return t('sstv.refuse.avif')
    case 'tiff':
      return t('sstv.refuse.tiff')
    case 'raw':
      return t('sstv.refuse.raw')
    case 'psd':
      return t('sstv.refuse.psd')
    case 'svg':
      return t('sstv.refuse.svg')
    default:
      return null
  }
}

/** The first four bytes as hex, for the "that isn't an image" message — naming what
 *  the file actually starts with beats "could not load that image". */
function magicHex(b: Uint8Array): string {
  return Array.from(b.subarray(0, 4))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join(' ')
}
/** Pack the RGB channels of RGBA canvas data (dropping alpha) into base64 — the
 * raw row-major RGB the `sstv_send` backend validates against the mode's size. */
function rgbToBase64(data: Uint8ClampedArray, pixels: number): string {
  const rgb = new Uint8Array(pixels * 3)
  for (let i = 0, o = 0; i < pixels; i++) {
    const s = i * 4
    rgb[o++] = data[s]
    rgb[o++] = data[s + 1]
    rgb[o++] = data[s + 2]
  }
  // Chunked so a big frame (PD-290 ≈ 1.4 MB) never overflows the call stack.
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < rgb.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, rgb.subarray(i, i + CHUNK) as unknown as number[])
  }
  return btoa(bin)
}

/** Give back a decoded picture let go of: an ImageBitmap holds its pixels until closed. The `<img>`
 *  fallback decode has nothing to close. */
function closeImage(img: CanvasImageSource): void {
  if (typeof (img as { close?: unknown }).close === 'function') (img as ImageBitmap).close()
}

/** "1:52" from a seconds count (m:ss). */
function fmtClock(secs: number): string {
  const s = Math.max(0, Math.round(secs))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The board widget each of SSTV's ⊞ Panels ids shows (the panel record keeps the view's own ids). */
const SSTV_WIDGET_OF: Readonly<Record<SstvPanelId, string>> = {
  scope: 'waterfall',
  rfScope: 'rfScope',
  txMetersPane: 'txMetersPane',
  txcompose: 'sstvComposer',
  gallery: 'sstvGallery',
}
/** Where SSTV's head heights are kept, per window. */
const SSTV_HEAD_FILL_KEY = 'nexus.sstv.headFill'

interface Props {
  /** Live snapshot — may be absent while the app is still connecting; the shell
   * (canvas / gallery) renders without it, only the header needs it. */
  snap?: AppSnapshot | null
  /** Palette name for the band waterfall (same value the Operate cockpit uses). */
  theme?: string
  /** Wheel sensitivity (Settings) — how much scroll one tuning step costs on the readout. */
  wheelSensitivity?: number
  /** Settings ▸ SSTV — default transmit mode: a `sstvModes.ts` slug, or
   *  'auto'/undefined to keep the band-aware pick. */
  txModeDefault?: string
  /** Settings ▸ SSTV: append the operator's callsign as an FSK ID burst
   *  after each transmitted picture (default off). Read here for ONE reason — the
   *  key-down time this screen quotes before Send must include it. The burst itself
   *  is appended in Rust, inside `sstv_send`, where no webview path can bypass it. */
  txFskId?: boolean
  /** Settings ▸ SSTV — transmit power, percent. null/undefined = leave the
   *  rig's power alone (the shipped behaviour). */
  txPowerPct?: number | null
  /** Apply a snapshot returned by a command without waiting for the poll. */
  onSnap?: (snap: AppSnapshot) => void
  /** True when SSTV is the visible view. The view stays MOUNTED in its
   * keep-alive host (the armed receiver keeps listening in the backend either
   * way); this flag pauses the display poll while hidden — the same gate the
   * FT8 cockpit uses for its render loop. */
  active?: boolean
  /** QSY to a band-plan channel (the shared App setFrequency path). */
  onSetFrequency?: (dialMhz: number, band: string, mode: string) => void
  /** The app's own tune on opening (`sstvTuneOnOpen`: machinery provenance, so the channel is
   *  never remembered as the operator's Phone dial). Absent ⇒ no tune on opening. */
  onTuneOnOpen?: (dialMhz: number, band: string, mode: string) => void
  /** Settings ▸ SSTV ▸ tune to the band's SSTV frequency when SSTV opens (#451, default
   *  off): each entry tunes to [`sstvChannelOnOpen`]'s channel through `onTuneOnOpen`. Undefined
   *  = not known yet (the settings still loading): an entry waits for the answer. */
  tuneOnOpen?: boolean
  /** Arm/disarm TX (WSJT-X "Enable Tx") — the header pill becomes the arm control, since the
   * TopBar's Enable-Tx is hidden with the digital chrome in this view. Without it, an SSTV
   * send sits at the "TX is off" gate with no way to arm from this screen. */
  onSetTxEnabled?: (on: boolean) => void
  /** Panel visibility/resize record — host-owned (App), so it survives this view's remounts.
   *  Optional: without it the panels all show and there's no ⊞ menu. */
  panels?: PanelLayoutApi<SstvPanelId>
  /** Draw SSTV in its board frame (the main window's screen): the board's head and canvas, the view's own strip and
   *  transmit bar round them. Absent: the view as it always was (the pop-out, the tests that mount it). */
  framed?: boolean
  /** Is THIS radio set to hold the data submode for as long as the SSTV receiver runs
   *  (`Settings::sstv_hold_data_submode`, per radio, default off)? Absent/false ⇒ the rig drops
   *  back to plain USB/FM between pictures, and the view says where the switch is — see the
   *  signpost below. */
  holdDataSubmode?: boolean
  /** Open Settings at a section id (see settings/registry.ts). Absent ⇒ the audio and
   * callsign faults below say what to fix without offering to take you there. */
  onOpenSettings?: (target: string) => void
}

/** Display labels for the SSTV removable panels (the ⊞ Panels menu). Resolved when the menu
 *  is BUILT — a module constant would freeze the first locale loaded. */
const sstvPanelLabels = (): Record<SstvPanelId, string> => ({
  // The BAND waterfall — the half of the RX stage that stands in for a picture when nothing is
  // decoding. Named for what the tick removes: an arriving picture still takes the stage
  // whatever this box says, because the decode is not a panel. See the gate at the stage.
  scope: t('sstv.panel.waterfall'),
  rfScope: t('rfScope.title'),
  txMetersPane: t('meters.tx.pane.title'),
  txcompose: t('sstv.panel.txcompose'),
  gallery: t('sstv.panel.gallery'),
})

/** The word a screen reader reads off an overlay colour swatch. The palette id in
 *  `sstvOverlay.ts` is the STORED VALUE and never moves; only the word does. An id with no
 *  word falls back to the id, which is what it read before. */
function overlayColorLabel(id: string): string {
  switch (id) {
    case 'white':
      return t('sstv.tx.overlay.color.white')
    case 'black':
      return t('sstv.tx.overlay.color.black')
    case 'yellow':
      return t('sstv.tx.overlay.color.yellow')
    case 'orange':
      return t('sstv.tx.overlay.color.orange')
    case 'red':
      return t('sstv.tx.overlay.color.red')
    case 'green':
      return t('sstv.tx.overlay.color.green')
    case 'cyan':
      return t('sstv.tx.overlay.color.cyan')
    case 'blue':
      return t('sstv.tx.overlay.color.blue')
    default:
      return id
  }
}

/** Tauri v2 convertFileSrc without the npm package (this app talks to the
 * injected bridge directly — see api.ts): map an absolute file path to the
 * asset-protocol URL the webview may load under the tauri.conf.json
 * assetProtocol scope (asset://localhost/… on Linux/macOS,
 * http://asset.localhost/… on Windows). Null outside the desktop shell. */
export function assetUrl(path: string): string | null {
  const w = window as unknown as {
    __TAURI_INTERNALS__?: { convertFileSrc?: (p: string, protocol?: string) => string }
    __TAURI__?: { core?: { convertFileSrc?: (p: string, protocol?: string) => string } }
  }
  const conv = w.__TAURI_INTERNALS__?.convertFileSrc ?? w.__TAURI__?.core?.convertFileSrc
  try {
    return conv ? conv(path) : null
  } catch {
    return null
  }
}

/** Rasterize one of OUR gallery BMPs (sstv_store.rs writes a fixed layout:
 * 54-byte header, 24 bpp, BI_RGB, bottom-up BGR rows padded to 4 bytes) onto a
 * canvas — the fallback when the webview's <img> can't decode BMP. Tolerates a
 * top-down (negative height) variant; anything else is silently skipped. */
function drawBmp(canvas: HTMLCanvasElement | null, buf: ArrayBuffer): void {
  if (!canvas || buf.byteLength < 54) return
  const v = new DataView(buf)
  if (v.getUint16(0, false) !== 0x424d) return // "BM"
  const off = v.getUint32(10, true)
  const w = v.getInt32(18, true)
  const rawH = v.getInt32(22, true)
  const bpp = v.getUint16(28, true)
  const comp = v.getUint32(30, true)
  if (w <= 0 || rawH === 0 || bpp !== 24 || comp !== 0) return
  const bottomUp = rawH > 0
  const h = Math.abs(rawH)
  const stride = Math.ceil((w * 3) / 4) * 4
  if (off + stride * h > buf.byteLength) return
  const bytes = new Uint8Array(buf)
  const img = new ImageData(w, h)
  for (let y = 0; y < h; y++) {
    const srcRow = off + (bottomUp ? h - 1 - y : y) * stride
    for (let x = 0; x < w; x++) {
      const s = srcRow + x * 3
      const d = (y * w + x) * 4
      img.data[d] = bytes[s + 2] // BGR → RGB
      img.data[d + 1] = bytes[s + 1]
      img.data[d + 2] = bytes[s]
      img.data[d + 3] = 255
    }
  }
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')?.putImageData(img, 0, 0)
}

// ---------------------------------------------------------------------------
// ⭐ WHAT THE RECEIVER IS HEARING.
//
// THE BUG THIS EXISTS FOR (field report, FTdx10 on 14.236 then 14.230): "I hear a
// signal but the SSTV is not decoding." The idle screen said one thing —
// "Tune 14.230 / 145.800 — images decode here" — whether the receiver was never
// started, the capture device was delivering nothing, the input was live but
// silent, or a strong signal was arriving in a mode this build cannot decode. Four
// completely different situations, three of them fixable in seconds once named,
// all rendered identically. Worse, that hint named two frequencies while the
// operator was sitting on a third.
//
// Same ladder discipline as `aprsDecodeStatus`: most-actionable first, present
// tense only where a recent fact backs it, and never a claim the counters cannot
// support.
// ---------------------------------------------------------------------------

/** How the SSTV receiver is doing — drives the caption's tone as well as its text. */
export type SstvRxState =
  | 'off'
  | 'starting'
  | 'transmitting'
  | 'nocapture'
  | 'silent'
  | 'listening'
  | 'unsupported'
  | 'decoded'

/** Audio has to have arrived within this long for the tap to count as fed. The
 * radio loop feeds it on its own cadence and can stall on blocking CAT, so this is
 * generous — it is looking for a dead capture device, not a slow one.
 *
 * Twice `aprsDecodeStatus`'s window on purpose: SSTV shares the radio loop's tap
 * with the FT decoders, whose per-iteration work is far heavier than APRS's. */
const AUDIO_STALE_SEC = 10
/** Wait for a few drains before crying "no input": arming resets the health and the
 * view re-reads it immediately, so `lastAudioUnix` is legitimately null for a moment.
 * 20 drains is ~2 s at the decode thread's 100 ms poll — long enough that a slow
 * first fill cannot flash an alarm, short enough to name a real fault straight away. */
const MIN_DRAINS_BEFORE_CAPTURE_FAULT = 20
/** Below this peak the input is delivering samples but nothing audible. */
const SILENT_PEAK = 0.002
/** An unsupported-mode burst is news for this long; after that it is history. */
const UNKNOWN_VIS_RECENT_SEC = 300
/** The dial at and above which FM is a mode the app will command — 29.0 MHz is the bottom of
 * the 10 m FM segment, and below it FM is not used. Mirrors the floor in `Settings::rig_mode`
 * and `Engine::rig_mode_effective` (`fm_does_not_follow_the_operator_down_to_hf`); it is a
 * documented bug fix, so this only DECIDES WHAT TO SHOW and never changes what is commanded. */
const FM_FLOOR_MHZ = 29.0
/** The top of HF: below it a band with no SSTV channel falls back to 20 m's on opening the
 *  screen (`sstvChannelOnOpen`); above it nothing does. */
const HF_TOP_MHZ = 30
/** How near a plan channel a dial counts as already ON it: half the 3 kHz between 20 m's SSTV
 *  channels, so 14.230 and 14.233 stay two places and a dial a little off either is on it. */
const ON_CHANNEL_MHZ = 0.0015
/** The ISS SSTV downlinks: 145.800 (ARISS's usual PD120 events) and 437.550 (Robot 36, the
 *  October 2026 RS0ISS event) — the engine's `ISS_SSTV_DOWNLINKS_MHZ`. Dial readings, so they
 *  live here and the one in play is interpolated into the soft-guard prompt rather than written
 *  inside it. */
const ISS_SSTV_DOWNLINKS_MHZ = [145.8, 437.55]
/** How far from a band-plan SSTV channel the "images appear at …" pointer still describes where
 * the operator is. Two figures, because a channel means different things either side of the FM
 * floor: on HF the calling frequency is the band's single activity centre and naming it is
 * useful from anywhere on the band, while on VHF/UHF each entry is a discrete machine —
 * 145.800 is the ISS downlink, 1.3 MHz from the 144.500 calling channel, and telling an
 * operator sitting on their local repeater that "images on this band appear at 145.800" is the
 * caption the field report called incorrect. */
const SUGGEST_WITHIN_MHZ_HF = 0.5
const SUGGEST_WITHIN_MHZ_VHF = 0.1

/** "3 min" / "45 s" — the age of a stamped fact. */
function ageLabel(unix: number, nowSec: number): string {
  const s = Math.max(0, nowSec - unix)
  if (s < 90) return `${s} s`
  if (s < 5400) return `${Math.round(s / 60)} min`
  return `${Math.round(s / 3600)} h`
}

/** The SSTV calling channel for the band the radio is on, from the built-in plan —
 * never a hardcoded pair. Prefers the channel nearest the current dial, so an
 * operator on 20 m is told about 14.236 rather than 14.230 when that is where they
 * are. Null when the plan carries nothing for this band.
 *
 * ⭐ AND THE NEAREST MATCH IS BOUNDED (field report, 2026-08-12: "the text under the waterfall
 * is incorrect when I am in custom mode"). Unbounded, it named the nearest plan row however
 * far away it was — so an operator on their own 2 m FM repeater was told "images on this band
 * appear at 145.800 FM", the ISS downlink, a frequency this app itself guards with a confirm
 * dialog before transmitting. Past the bound the caption simply says nothing about where to
 * tune, which is honest: on a custom channel the operator already knows where they are.
 * See `SUGGEST_WITHIN_MHZ_HF` / `_VHF` for why the bound differs by band. */
export function sstvChannelForDial(plan: BandChannel[], dialMhz?: number): BandChannel | null {
  if (dialMhz == null || !Number.isFinite(dialMhz)) return null
  const band = bandLabelForMhz(dialMhz)
  if (!band) return null
  const onBand = plan.filter((c) => c.band === band || c.band.startsWith(`${band}-`))
  if (onBand.length === 0) return null
  const nearest = onBand.reduce((best, c) =>
    Math.abs(c.dialMhz - dialMhz) < Math.abs(best.dialMhz - dialMhz) ? c : best,
  )
  const within = dialMhz >= FM_FLOOR_MHZ ? SUGGEST_WITHIN_MHZ_VHF : SUGGEST_WITHIN_MHZ_HF
  return Math.abs(nearest.dialMhz - dialMhz) <= within ? nearest : null
}

/** #451: where Settings ▸ SSTV ▸ "Tune to the band's SSTV frequency when SSTV opens"
 * moves the dial on entering the screen, or null to leave it.
 *
 * The band's own SSTV channel: the plan row named for the band alone ("20m", not "20m-alt"),
 * which is its calling frequency — 14.230 on 20 m, the US channels on 80 m and 40 m (their EU
 * rows are a pick away in the band picker). A band with none (30 m), or a dial off the bands,
 * goes to 20 m's, the worldwide SSTV calling frequency — but only from HF: a VHF/UHF band with no
 * SSTV row is left alone, since 14.230 is not that band's frequency and the radio may not cover
 * it. 2 m is left alone too: its own row is the ISS downlink (145.800), which is never tuned
 * here, and the engine refuses it and any dial a satellite pass owns (`sstv_tune_on_open`).
 *
 * Null when the dial is ALREADY on an SSTV channel — within [`ON_CHANNEL_MHZ`] of any plan row:
 * an overflow the operator picked, or 145.800 where the ISS pass auto-arm parked it. Opening the
 * screen never pulls them off it. (Not the caption's [`sstvChannelForDial`] bound: that one names
 * a channel from anywhere within 500 kHz on HF, which takes in FT8's 14.074.) */
export function sstvChannelOnOpen(plan: BandChannel[], dialMhz?: number): BandChannel | null {
  if (dialMhz == null || !Number.isFinite(dialMhz) || plan.length === 0) return null
  if (plan.some((c) => Math.abs(c.dialMhz - dialMhz) < ON_CHANNEL_MHZ)) return null
  const band = bandLabelForMhz(dialMhz)
  const own = band ? plan.find((c) => c.band === band) : undefined
  // NEVER THE ISS DOWNLINK: 2 m's own row is 145.800, a receive-only space channel, and never
  // where 2 m SSTV is. A band whose own row is a downlink is left alone, like one with none.
  // (437.550's row is "70cm-iss", never a band's own row — pinned in bandplan.rs.)
  if (own && Math.abs(own.dialMhz - ISS_SSTV_DOWNLINKS_MHZ[0]) < ON_CHANNEL_MHZ) return null
  if (own) return own
  if (dialMhz >= HF_TOP_MHZ) return null
  return plan.find((c) => c.band === '20m') ?? null
}

/** Turn receiver health into what the operator should be told while no picture is
 * coming in. `channel` is the SSTV calling frequency for the band they are on. */
export function sstvDecodeStatus(
  health: SstvHealth | null | undefined,
  nowSec: number,
  channel: BandChannel | null,
): { state: SstvRxState; text: string } {
  // Where to point the radio — an appositive the caller either has or has not, interpolated
  // WHOLE (with its own leading space) into each state's sentence rather than glued onto the
  // end of one. Derived from the band plan rather than frozen into a sentence; the dial
  // reading and the mode name are values.
  const where = channel
    ? t('sstv.rx.where', { freq: channel.dialMhz.toFixed(3), mode: channel.mode })
    : ''
  if (!health || !health.armed) {
    return { state: 'off', text: t('sstv.rx.off', { where }) }
  }
  // ⛔ OUR OWN TRANSMISSION, BEFORE ANY JUDGEMENT OF THE INPUT. While we send (and for a moment
  // after) the engine hands the decoder nothing on purpose — the radio's audio is then our own
  // picture, which must never be decoded as received — so nothing below can be read from it: a
  // stale stamp would cry "nothing arriving" and a held level would claim to be listening.
  if (health.transmitting) {
    return { state: 'transmitting', text: t('sstv.rx.transmitting') }
  }
  // NOTHING ARRIVING — the only genuine capture fault, and held apart from a zero
  // LEVEL below because the two have opposite fixes. What you hear on the speaker
  // says nothing about what the app is capturing, which is exactly the trap the
  // field report fell into.
  //
  // The two audio faults name the CONTROL — "Input Device (RX)" is the label the
  // operator is looking for once they get there. They used to say "Settings → Audio
  // input", a name that appears nowhere in the panel; the caption renders a button to
  // the section beside this text, so the sentence no longer has to carry a path.
  const noArrivals = health.lastAudioUnix == null || nowSec - health.lastAudioUnix > AUDIO_STALE_SEC
  if (noArrivals && health.drains >= MIN_DRAINS_BEFORE_CAPTURE_FAULT) {
    return { state: 'nocapture', text: t('sstv.rx.nocapture') }
  }
  // ⚠️ NO READING YET — and it must not be dressed up as one. Arming resets the
  // health and the view re-reads it in the same breath, so for the first couple of
  // seconds nothing has been reported at all: no drains, no stamp, a peak of zero.
  // Without this rung that fell through to `silent`, whose text accuses the operator
  // of having the wrong sound card — shown on EVERY entry to the view, before the
  // decode thread had drained even once, and shown permanently in the one case where
  // it never drains (a decoder that fails to construct). Absence of evidence is its
  // own state; saying so costs nothing and blames nobody.
  if (health.lastAudioUnix == null) {
    return { state: 'starting', text: t('sstv.rx.starting', { where }) }
  }
  // ⭐ AN UNSUPPORTED MODE OUTRANKS EVERYTHING BELOW. A clean header arrived and was
  // thrown away — the single most misleading way SSTV can fail, because the screen
  // is identical to a dead band. This used to be a console line nobody could see.
  if (
    health.unknownVis > 0 &&
    health.lastUnknownVisUnix != null &&
    nowSec - health.lastUnknownVisUnix <= UNKNOWN_VIS_RECENT_SEC
  ) {
    const code = health.lastUnknownVisCode
    // The VIS clause is a hex identifier off the wire — a token, built here and interpolated
    // whole, never written into a translatable sentence.
    const vis = code != null ? ` (VIS 0x${code.toString(16).toUpperCase()})` : ''
    return {
      state: 'unsupported',
      text: t('sstv.rx.unsupported', {
        age: ageLabel(health.lastUnknownVisUnix, nowSec),
        vis,
      }),
    }
  }
  // A decode LATCHES: a completed picture is a durable fact about the whole chain,
  // unlike a claim about what the band is doing right now.
  if (health.images > 0 && health.lastImageUnix != null) {
    return {
      state: 'decoded',
      // `{{count}}` picks the plural form — never a hand-rolled `s`, which is
      // unrepresentable in most languages.
      text: t('sstv.rx.decoded', {
        count: health.images,
        age: ageLabel(health.lastImageUnix, nowSec),
      }),
    }
  }
  // ARRIVING BUT SILENT — a routing or level problem, not a band problem.
  if (health.audioPeak < SILENT_PEAK) {
    return { state: 'silent', text: t('sstv.rx.silent', { where }) }
  }
  // THE HEALTHY IDLE STATE. It says the audio is being heard, which is the one thing
  // the old hint could never say.
  return { state: 'listening', text: t('sstv.rx.listening', { where }) }
}

/** "2026-07-17 15:30Z" from the gallery's ISO stamp (raw string if unexpected). */
export function fmtUtc(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)
    ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}Z`
    : iso
}

/** One completed gallery image over the asset protocol.
 *
 * Images received from 2026-08-15 on are PNG, which every webview decodes natively — the
 * canvas fallback below is for the `.bmp` files older galleries are full of, on webviews whose
 * <img> cannot read BMP (older WebKitGTK). It is SCOPED TO .bmp on purpose: `drawBmp` parses a
 * BMP header, so pointing it at a PNG that failed for some OTHER reason (a scope miss, a
 * deleted file) would silently draw nothing — a blank box that looks exactly like the bug it
 * would be hiding. Anything not .bmp keeps the broken-image indicator, which is at least
 * honest. Outside the shell (tests) → caption-only card. */
export function GalleryThumb({ entry, remoteSrc }: { entry: SstvGalleryEntry; remoteSrc?: string | null }) {
  // On a computer driving the station from afar the path is on the STATION's disk, so the
  // picture is asked of the station rather than read here at that path.
  const driving = remoteSrc === undefined && drivesAnotherStation()
  const fetched = useStationPicture(entry.path, driving)
  const src = remoteSrc !== undefined ? remoteSrc : driving ? fetched : assetUrl(entry.path)
  const isBmp = /\.bmp$/i.test(entry.path)
  const [fallback, setFallback] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!fallback || !src) return
    let alive = true
    fetch(src)
      .then((r) => r.arrayBuffer())
      .then((buf) => {
        if (alive) drawBmp(canvasRef.current, buf)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [fallback, src])
  const alt = t('sstv.gallery.thumb.alt', { mode: entry.mode, when: fmtUtc(entry.finishedUtc) })
  if (!src) return null
  return fallback ? (
    <canvas ref={canvasRef} className="sstv-thumb-img" role="img" aria-label={alt} />
  ) : (
    <img
      className="sstv-thumb-img"
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => isBmp && setFallback(true)}
    />
  )
}

// A browser download name from the picture's own caption, never the station's file path.
export const sstvDownloadName = (g: SstvGalleryEntry) =>
  `nexus-sstv-${`${g.finishedUtc}-${g.mode}`.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')}${g.path.slice(-4).toLowerCase()}`

function ReceivedThumb({entry}: {entry:SstvGalleryEntry}) {
  // ⭐ CLICK THE PICTURE TO LOOK AT IT. Clicking a thumbnail did nothing at all until
  // now: the gallery offered delete, edit-and-resend and Reveal in folder, so examining
  // a picture that had just arrived meant leaving Nexus for a file manager. It opens in
  // ITS OWN WINDOW (the torn-off-panel pattern) rather than a modal, so it can sit on a
  // second monitor while the next picture comes in — the operator's decision. A button
  // and not a click handler on the <figure>, so it is reachable from the keyboard and
  // announces itself; the delete and edit buttons keep sitting on top of it.
  return (
    <button type="button" className="sstv-thumb-open"
      aria-label={t('sstv.gallery.open.aria',{mode:entry.mode,when:fmtUtc(entry.finishedUtc)})}
      title={t('sstv.gallery.open.title')}
      onClick={()=>{setViewerPicture(entry.path);void openPanelWindow(SSTV_VIEWER_PANEL).catch(()=>{})}}>
      <GalleryThumb entry={entry}/>
    </button>
  )
}

/**
 * SSTV view (Digital rail: FT · Tempo · RTTY · SSTV) — LIVE RX-first: arm the
 * receiver and any VIS header heard auto-decodes; the in-flight image renders
 * on the canvas and finished images land in the gallery (auto-saved BMPs with
 * mode/UTC/frequency metadata). Mounted in a keep-alive host so the armed
 * receiver keeps listening while the operator is on another section.
 * txState=false: nothing here transmits.
 */
export function SstvView({ snap, theme = 'default', onSnap, active = true, onSetFrequency, onTuneOnOpen, tuneOnOpen, onSetTxEnabled, wheelSensitivity, txModeDefault, txFskId, txPowerPct, panels, onOpenSettings, holdDataSubmode, framed = false }: Props) {
  // Deleting a received picture is permanent and it is the operator's only copy, so a browser may
  // do it only while the station advertises its gallery verb.
  // Panels (Phase 3): the RX canvas + the TX bar are pinned chrome (never panels); only the
  // Transmit composer and the Gallery are removable (⊞ menu). They render through
  // CockpitPaneFrame with ROLES — the composer is fit="content" (a drop zone cannot use
  // surplus height), the gallery fills — so the old seam/share machinery is meaningless
  // here and was removed with the 50/50 `.sstv-lower` split (census #10).
  // md and up the TX strip carries the read-only TX meters in its empty right side (Phone's and CW's
  // compact dock, `.cockpit-txstrip-meters`): SSTV carries the picture in the audio, so the ALC beside
  // the RF power and Tune is what keeps an overdriven picture off the air. Below md there is no room.
  const chrome = useCompactChrome()
  // THE BOARD IN USE (features/widgets/boardHost): this screen's place shows a board of the operator's own once one is
  // picked; until then the factory board, drawn from this window's record as before. The ⊞ Panels entries that are a
  // widget of the board read and write the board in use (components/digitalScreen `useDigitalBoardInUse`).
  const digitalBoard = useDigitalBoardInUse<SstvPanelId>({
    screen: 'sstv',
    framed,
    onAir: snap != null && isOnAir(snap.radio),
    contestRunning: snap?.fieldDay?.running === true,
    widgetOf: SSTV_WIDGET_OF,
  })
  const host = panels ? panelHost(digitalBoard.api(panels), { menu: SSTV_PANEL_IDS, side: [], main: 'gallery', labels: sstvPanelLabels(), shipsHidden: SSTV_PANELS.defaultRemoved }) : null
  // No panel record (a render without a host): every pane at its vocabulary's default — shown,
  // except the RF scope pane, which ships hidden (`defaultRemoved`).
  const shown = (id: SstvPanelId) => (host ? host.shown(id) : !SSTV_PANELS.defaultRemoved?.includes(id))
  // IN THE BOARD FRAME A PANE IS BUILT WHATEVER IS TICKED: which panes are on the board is the board's alone (the
  // ticks are applied to the board, at `board`), so a pane a board places is never without its element.
  const built = (id: SstvPanelId) => framed || shown(id)
  // The pane's own ✕ — the SAME setPanelState the ⊞ tick makes (panelHost.closeProps).
  const closeProps = (id: SstvPanelId) => (host ? host.closeProps(id) : {})
  // THE LARGE TX METERS PANE: ships hidden, so with no panel record it stays hidden (CW's and Phone's rule).
  const hasMetersPane = host != null && shown('txMetersPane')
  // Live decoder state — polled at 1 Hz while this is the visible view (the
  // backend keeps decoding while hidden; the first tick catches the display up).
  const [sstv, setSstv] = useState<SstvState | null>(null)
  // A poll that cannot be reached is NOT an idle receiver. Swallowing the rejection
  // left `sstv` null, which renders exactly like "not armed, nothing heard" — the UI
  // stating a belief it had no evidence for, on the one screen the operator turns to
  // when nothing is happening.
  const [pollError, setPollError] = useState(false)
  // Ticks the age clock in the status line (the counters are cumulative; their
  // stamps are what make the sentence honest).
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  // Live snapshot ref so the Send handler reads the CURRENT dial/privileges (same
  // pattern as the CW/RTTY cockpits).
  const snapRef = useRef(snap)
  snapRef.current = snap
  useEffect(() => {
    if (!active) return
    // The local clock ticks on its own: the state read below is single-flight (#335 —
    // `get_sstv_state` takes the engine mutex, so a tick skips while the last read is out), and
    // a skipped read must not stop the clock.
    const clock = () => setNow(Math.floor(Date.now() / 1000))
    clock()
    const clockId = window.setInterval(clock, 1000)
    const stop = pollSingleFlight('sstv state', 1000, (owns) =>
      getSstvState()
        .then((s) => {
          if (owns()) {
            setSstv(s)
            setPollError(false)
          }
        })
        .catch(() => {
          if (owns()) setPollError(true)
        }),
    )
    return () => {
      window.clearInterval(clockId)
      stop()
    }
  }, [active])

  // ⭐ START THE RECEIVER ON ENTERING THE VIEW, so SSTV does not open on a screen
  // that will never decode anything. Rising edge of `active`, not mount — this view
  // is kept alive across navigation (App renders it hidden), so it mounts once per
  // session.
  //
  // ⚠️ RX ONLY, and the ENGINE is what guarantees that: `sstv_auto_arm` only ever
  // upgrades from off and refuses once the operator has explicitly stopped the
  // receiver this session. Nothing on the SSTV TX path is reachable from it —
  // `sstv_tx` is written by `sstv_send` alone. The policy lives in the engine rather
  // than in a ref here so a remount cannot lose it.
  const autoArmed = useRef(false)
  useEffect(() => {
    if (!active) {
      autoArmed.current = false
      return
    }
    if (autoArmed.current) return
    autoArmed.current = true
    // Re-READ rather than trusting this call's own return: the 1 Hz poll is running
    // beside it, and the reply to a command issued at entry must never overwrite a
    // fresher snapshot (the same shape as the APRS cockpit's auto-arm).
    void sstvAutoArm()
      .then(() => getSstvState())
      .then(setSstv)
      .catch(() => {})
  }, [active])

  const armed = sstv?.armed === true
  const toggleArm = () => {
    void sstvArm(!armed)
      .then(setSstv)
      .catch(() => pushToast(t('sstv.arm.failed'), 'error'))
  }

  // #202 — start a receive by hand, for a picture already in progress or one whose VIS
  // header was lost. The mode is the operator's answer and nothing infers it: a decode
  // with no header has no way to know, and guessing is what was reverted in 2026-08.
  // Seeded from the Settings default transmit mode purely because it is the mode this
  // station works in; the operator changes it here without touching Settings.
  const [manualMode, setManualMode] = useState<string>(() =>
    txModeDefault && MODE_BY_SLUG[txModeDefault] ? txModeDefault : 'scottie1',
  )
  // Extra key-down from the FSK callsign burst, when the operator has it on. Their own
  // callsign decides the length; a call the burst cannot carry costs nothing because no
  // burst is sent (the Rust encoder makes the same judgement, from the same floor).
  const idSecs =
    txFskId === true && (snap?.mycall ?? '').trim().length >= 3
      ? Math.round(fskIdSeconds((snap?.mycall ?? '').trim().length))
      : 0

  const manualStart = () => {
    void sstvManualRx(manualMode)
      .then(setSstv)
      .catch(() => pushToast(t('sstv.manualRx.failed'), 'error'))
  }

  // Licensed SSTV calling frequencies (built-in band plan — 14.230, the 20 m
  // overflow channels, the ISS 145.800 FM downlink, …), same source as the CW/Phone
  // band pickers. Feeds BOTH the band picker and the idle caption: the caption used
  // to hardcode two frequencies while this list, already in hand, held a dozen.
  const [plan, setPlan] = useState<BandChannel[]>([])
  // RF drive, %, pushed to the rig only once the operator touches it — the same contract
  // as the Phone cockpit's slider. Deliberately not read back from CAT: no rig reports
  // drive reliably, and a wrong read-back here would move the operator's power for them.
  const [txPower, setTxPower] = useState(100)
  // Settings ▸ SSTV seeds that slider. Tracks whether the operator has since
  // dragged it, because a drag already reached the rig and must not be re-sent at Send.
  //
  // ⚠️ THIS EFFECT MUST NOT CALL setRfPower. Opening a screen may not move the operator's
  // power — notify, never act unattended. It seeds the control only; the value reaches the
  // rig at Send, which is already a rig-commanding act.
  const powerTouched = useRef(false)
  useEffect(() => {
    if (txPowerPct == null) return
    powerTouched.current = false // a Settings change supersedes this session's drag
    setTxPower(Math.min(100, Math.max(0, Math.round(txPowerPct))))
  }, [txPowerPct])
  useEffect(() => {
    void getLicensedBandPlan('sstv').then(setPlan).catch(() => {})
  }, [])

  // #451: TUNE TO THE BAND'S SSTV FREQUENCY ON ENTRY, when the operator has asked for it
  // (`tuneOnOpen`, off by default — opening a screen otherwise asserts nothing about the dial).
  // Once per entry, on the rising edge of `active` like the receiver's arm above, and decided
  // the first time the plan and a snapshot are both in hand. Through `onTuneOnOpen`: the band
  // picker's own claim of Phone and QSY, so the rig lands as a pick of that channel lands it, but
  // declared the app's tune, so the operator's own Phone dial is kept and this one never is.
  //
  // ⚠️ A radio transmitting or sending a tune carrier is never moved, and that entry is spent:
  // the screen does not come back and retune it when the carrier drops, minutes later, under an
  // operator who has since tuned by hand.
  const tuneEntry = useRef<'pending' | 'done'>('pending')
  const entryRadio = snap?.radio
  useEffect(() => {
    if (!active) {
      tuneEntry.current = 'pending'
      return
    }
    if (tuneEntry.current !== 'pending') return
    if (tuneOnOpen === undefined) return // the settings have not said yet
    // Off at entry: this visit is not one to tune on, even if the option is switched on during it.
    if (!tuneOnOpen || !onTuneOnOpen) {
      tuneEntry.current = 'done'
      return
    }
    if (plan.length === 0 || !entryRadio) return
    tuneEntry.current = 'done'
    if (entryRadio.transmitting || entryRadio.tuning) return
    const to = sstvChannelOnOpen(plan, entryRadio.dialMhz)
    if (to) onTuneOnOpen(to.dialMhz, to.band, to.mode)
  }, [active, tuneOnOpen, onTuneOnOpen, plan, entryRadio])

  // Commit a typed dial from the shared header readout; rejects out-of-plan
  // frequencies with a toast (same as the other cockpits).
  const commitDial = (mhz: number) => {
    // An EMPTY band label is not a refusal: listening off the ham bands is first-class (operator,
    // 2026-08-13), so a typed WWV/shortwave/inter-band frequency tunes there. This used to toast
    // "outside the band plan" and discard the entry.
    // #45: the CURRENT sideband is right for a retune inside a band and wrong the moment the
    // band changes — picking 20 m from 40 m carried LSB across, so the menu offered USB and the
    // rig went to 14.230 LSB. `sidebandForQsy` corrects only across the 10 MHz boundary.
    onSetFrequency?.(mhz, bandLabelForMhz(mhz), sidebandForQsy(mhz, snap?.radio.dialMhz ?? mhz, snap?.radio.sideband))
  }

  // In-flight preview → canvas at the preview's NATIVE size; CSS upscales it
  // crisp (image-rendering: pixelated — putImageData never smooths, so the only
  // smoothing risk is the CSS scale). Bad/short base64 keeps the last frame.
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const preview = sstv?.previewRgbBase64 ?? null
  const pw = sstv?.previewWidth ?? 0
  const ph = sstv?.previewHeight ?? 0
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !preview || pw <= 0 || ph <= 0) return
    try {
      const raw = atob(preview)
      if (raw.length < pw * ph * 3) return
      const img = new ImageData(pw, ph)
      for (let i = 0, d = 0; i < pw * ph; i++) {
        img.data[d++] = raw.charCodeAt(i * 3)
        img.data[d++] = raw.charCodeAt(i * 3 + 1)
        img.data[d++] = raw.charCodeAt(i * 3 + 2)
        img.data[d++] = 255
      }
      canvas.width = pw
      canvas.height = ph
      canvas.getContext('2d')?.putImageData(img, 0, 0)
    } catch {
      /* undecodable base64 → keep the last frame */
    }
  }, [preview, pw, ph])

  // THE PICTURE UPSCALE (census #9): measure the RX stage and show the decode at the
  // largest INTEGER multiple of its native size that fits — never a fractional scale
  // (integerScaleStep.ts has the ruling). The ResizeObserver is 0×0-guarded the same
  // way as useRegionCols: a hidden keep-alive host or mid-layout pass keeps the last
  // real measurement rather than collapsing the picture to 1×.
  // A CALLBACK REF, not useRef + a mount-only effect. The stage stopped being permanent when
  // the band waterfall gained a ⊞ entry (2026-08-16): unticked and idle, the whole section is
  // gone, and it comes BACK the instant a VIS lands. A `[]` effect reading `stageRef.current`
  // attaches once, at a moment when there is nothing to observe, and never again — so the
  // picture the operator finally receives would render at the sheet's 480px 3× default with
  // the measured integer upscale silently never applied. React calls a callback ref on every
  // mount and unmount, so the observer follows the section instead of the first render.
  const [stageEl, setStageEl] = useState<HTMLElement | null>(null)
  // The stage's divider (layout L6) sizes the same element, and reads it through a ref object;
  // one callback feeds both, so the divider follows the section through its mounts too.
  const stageRef = useRef<HTMLElement | null>(null)
  const stageRefCb = useCallback((el: HTMLElement | null) => {
    stageRef.current = el
    setStageEl(el)
  }, [])
  const [stage, setStage] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = stageEl
    if (!el) return
    let raf = 0
    const measure = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w >= 2 && h >= 2) setStage((s) => (s.w === w && s.h === h ? s : { w, h }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [stageEl])
  // Fixed chrome between the stage's client box and the picture: .sstv-live padding
  // (2×space-3) + canvas border on the width; those plus the caption row and flex gap
  // on the height. Overestimating only costs margin; underestimating would trip the
  // CSS min(100%) yield and reintroduce the fractional blur the ruling forbids.
  // sstvImageWidth returns a whole multiple of pw whenever ≥1× fits; a stage shorter
  // than the native decode gets the fractional width that fits the HEIGHT (the axis
  // the CSS min(100%) yield cannot cover — it clipped top and bottom before).
  const STAGE_CHROME_W = 32
  const STAGE_CHROME_H = 64
  const imgW =
    pw > 0 && ph > 0 && stage.w > 0
      ? sstvImageWidth(pw, ph, stage.w - STAGE_CHROME_W, stage.h - STAGE_CHROME_H)
      : null

  // Honest V1 caption: the two-pass core lands lines nearly all at once at
  // completion, so until they land we say "decoding <mode>…" — never a fake
  // progress count. VIS-detected mode + total show immediately.
  //
  // ⚠️ AND IT SAYS HOW LONG THAT TAKES. `find_sync` needs the whole image buffered
  // before any line can be placed (decoder.rs `FINDSYNC_AUDIO_HEADROOM`), so a
  // Scottie 1 preview is a black rectangle for ~110 s and then the picture appears
  // all at once. Without the airtime beside it that reads as a hang — the operator's
  // words were "not working or decoding as the image comes in".
  const inFlight = sstv?.mode != null
  const txSecs = sstv?.mode ? SSTV_TX_MODES.find((m) => m.name === sstv.mode)?.seconds : undefined
  const caption =
    inFlight && sstv
      ? sstv.linesDone > 0
        ? t('sstv.caption.lines', {
            mode: sstv.mode as string,
            done: sstv.linesDone,
            total: sstv.linesTotal,
          })
        : txSecs != null
          ? t('sstv.caption.decoding.airtime', {
              mode: sstv.mode as string,
              clock: fmtClock(txSecs),
            })
          : t('sstv.caption.decoding', { mode: sstv.mode as string })
      : ''

  // What the receiver is hearing while no picture is coming in — the four states the
  // old one-line hint collapsed into one.
  const sstvChannel = sstvChannelForDial(plan, snap?.radio.dialMhz)
  const rx = pollError
    ? { state: 'off' as SstvRxState, text: t('sstv.rx.unreachable') }
    : sstvDecodeStatus(sstv?.health, now, sstvChannel)

  // ⚠️ SPEAK THE CHANGE, DON'T LIVE-REGION THE SENTENCE. The caption restates the
  // age of the last picture every second, so `role="status"` on it made a screen
  // reader re-announce the same paragraph ~90 times after one image. What is news is
  // the TRANSITION — the receiver going deaf, or a header arriving in a mode we
  // cannot decode — so announce that once, through the same bus the TX path uses.
  // The first reading per entry is skipped: it is the state the operator just walked
  // into, not a change, and the caption is right there.
  const spokenRx = useRef<SstvRxState | null>(null)
  useEffect(() => {
    if (!active) {
      spokenRx.current = null
      return
    }
    // ⚠️ Before the first poll answers there is no reading — and `sstvDecodeStatus`
    // renders that as `off`, which is also a real state. Seeding from it would make
    // the ordinary "not asked yet → hearing audio" settle read as a change and speak
    // on every entry to the view.
    if (sstv == null && !pollError) return
    if (spokenRx.current === rx.state) return
    const first = spokenRx.current === null
    spokenRx.current = rx.state
    if (!first) announce(rx.text)
  }, [active, sstv, pollError, rx.state, rx.text])

  // Gallery arrives oldest-first; show newest first.
  const gallery = sstv?.gallery && sstv.gallery.length > 0 ? [...sstv.gallery].reverse() : []

  // Delete one received image, after asking. The message names the PICTURE rather than saying
  // "are you sure", so the operator can tell which one they are about to lose — the tiles are
  // small and several look alike.
  const deleteImage = async (g: { path: string; mode: string; finishedUtc: string }) => {
    // Destructive, so it takes the same confirm on both sides; a browser needs the station's own
    // gallery hint on top of that, and without it the ✕ is dead rather than refused at the station.
    if (
      !(await confirmDialog({
        title: t('sstv.gallery.delete.confirm.title', {
          mode: g.mode,
          when: fmtUtc(g.finishedUtc),
        }),
        body: t('sstv.gallery.delete.confirm.body'),
        confirmLabel: t('sstv.gallery.delete.confirm.label'),
        danger: true,
      }))
    )
      return
    await withErrorToast(async () => {
      await sstvDeleteImage(g.path)
      setSstv(await getSstvState())
    }, t('sstv.gallery.delete.failed'))
  }

  // CLEARING OUT THE GALLERY: tick several pictures and delete them together. The ticks are kept
  // by path, and only those still in the gallery count, so a picture that went away some other way
  // never inflates the number the question names.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const pickedNow = gallery.filter((g) => picked.has(g.path))
  const togglePicked = (path: string) =>
    setPicked((cur) => {
      const next = new Set(cur)
      if (!next.delete(path)) next.add(path)
      return next
    })
  // One question for the whole batch, naming how many. The pictures that could not be removed stay
  // ticked, and the toast says how many and why.
  const deleteSelected = async () => {
    const targets = pickedNow.map((g) => g.path)
    if (targets.length === 0) return
    const count = targets.length
    if (
      !(await confirmDialog({
        title: t('sstv.gallery.deleteSelected.confirm.title', { count }),
        body: t('sstv.gallery.deleteSelected.confirm.body'),
        confirmLabel: t('sstv.gallery.deleteSelected.confirm.label', { count }),
        danger: true,
      }))
    )
      return
    await withErrorToast(async () => {
      const failed = await sstvDeleteImages(targets)
      setPicked(new Set(failed.map((f) => f.path)))
      setSstv(await getSstvState())
      if (failed.length > 0) {
        const reasons = [...new Set(failed.map((f) => f.reason))].join('; ')
        pushToast(t('sstv.gallery.deleteSelected.partial', { count: failed.length, reasons }), 'error')
      }
    }, t('sstv.gallery.deleteSelected.failed'))
  }

  /** Gallery → composer: fetch the received file over the asset protocol (the bridge
   *  the BMP fallback already proved) and run it through the ORDINARY loadImage path,
   *  so sniffing, orientation and the ident treat it like any dropped file. */
  const editAndResend = async (g: SstvGalleryEntry) => {
    const driving = drivesAnotherStation()
    const src = assetUrl(g.path)
    if (!src && !driving) return
    await withErrorToast(async () => {
      const buf = driving ? await stationPictureBytes(g.path) : await (await fetch(src!)).arrayBuffer()
      // A FILE NAME is never built from a translated word (the batch-8 ruling).
      const name = g.path.split(/[\\/]/).pop() ?? 'received-image'
      const res = await loadImage(new File([buf], name))
      if (res === 'superseded') return
      if (res === 'loaded') announce(t('sstv.gallery.edit.loaded', { mode: g.mode }))
      // The composer says why a picture was refused. Where it is not on screen, the reason is said here instead: a
      // picture that did not load brings no pane.
      else if (!composerOnScreen()) return pushToast(res.refused, 'error')
      revealComposer()
    }, t('sstv.gallery.edit.failed'))
  }

  const composerOnScreen = () => composeRef.current != null && tabInBack(composeRef.current) == null

  /** ✎ and ⧉ put a picture into the composer, so they bring it on screen. Closed, it is shown the way its ⊞ Panels
   *  tick shows it, and drawn at once (`flushSync`), so what follows finds it; a tab behind another is turned to. A
   *  pane on screen is only scrolled to: no board and no layout is written. */
  const revealComposer = () => {
    if (!composeRef.current && panels) {
      flushSync(() => digitalBoard.api(panels).setPanelState('txcompose', 'docked'))
      // The operator's own board could not be changed (making a first one says its own reason).
      if (!composeRef.current && digitalBoard.own) pushToast(t('boards.toast.exportFailed'), 'error')
    }
    tabInBack(composeRef.current)?.click()
    // The composer stands UNDER the gallery, so on a short window the picture just loaded was below the
    // fold and the click seemed to do nothing. Scrolled to the nearest way, the next frame (the loaded
    // preview has its size by then); focus stays on ✎.
    requestAnimationFrame(() => composeRef.current?.scrollIntoView({ block: 'nearest' }))
  }

  // ---------------------------------------------------------------------------
  // TX: compose an image and transmit it. Nothing here keys the rig until the
  // operator clicks Send — the backend re-checks every gate (Phone, TX-enabled,
  // license privileges, mutual exclusion, watchdog) and refuses with a reason we
  // toast. The SSTV view stays assert-nothing on entry; only Send keys.
  // ---------------------------------------------------------------------------
  const sending = sstv?.sending === true

  // Selected TX mode — band-aware default (VHF/2 m → PD-120 for ARISS; HF →
  // Scottie 1, the NA calling-frequency convention) until the operator picks one.
  const [modeSlug, setModeSlug] = useState('scottie1')
  const userPickedMode = useRef(false)
  const dialMhz = snap?.radio.dialMhz
  useEffect(() => {
    if (userPickedMode.current || dialMhz == null) return
    setModeSlug(dialMhz >= 30 ? 'pd120' : 'scottie1')
  }, [dialMhz])
  // An explicit Settings default outranks the band-aware pick, and arrives LATE — App fetches
  // settings after this keep-alive view has mounted. Keyed on the value, so a later Save wins
  // while a pick made in this cockpit stands (the prop did not change).
  //
  // ⚠️ THE LATCH IS SET FROM THE VALUE, AND THE EFFECT RUNS UNCONDITIONALLY. `userPickedMode`
  // is what holds the band-aware effect above off; early-returning on 'auto' would leave it
  // latched from a previous default, so setting the picker back to Automatic would silently do
  // nothing for the rest of the session. An unknown slug (hand-edited file, downgrade) counts
  // as no default and releases it too.
  useEffect(() => {
    const pinned = Boolean(txModeDefault && txModeDefault !== 'auto' && MODE_BY_SLUG[txModeDefault])
    userPickedMode.current = pinned
    if (pinned) setModeSlug(txModeDefault as string)
  }, [txModeDefault])
  const modeSlugRef = useRef(modeSlug)
  modeSlugRef.current = modeSlug
  const txMode = MODE_BY_SLUG[modeSlug]

  // ⭐ THE OPERATOR'S CALLSIGN, AND IT IS NOT OPTIONAL.
  //
  // Before this, an SSTV over went out with NO STATION IDENTIFICATION OF ANY KIND —
  // no burned-in overlay (this file was `drawImage` only, no `fillText` anywhere), no
  // CW ident (`cw_id_after_73` reaches `pending_cw_id` only through the FT/digital QSO
  // state machine; `Engine::sstv_send` never touched it), and the FSK ID is decode-only
  // with no encoder in the tree. One over is a single continuous PTT hold of up to
  // ~290 s of picture-only audio.
  //
  // §97.119(b)(4) lets the call ride in the picture itself, which is what the plate
  // does. It is unconditional on purpose: an ID with an off switch is an ID that is off
  // when it matters, and a toggle in the removable `txcompose` pane would disappear
  // with the pane. `snap.mycall` is already on AppSnapshot, so no new prop is needed —
  // the settings key is required at SettingsPanel's Station section.
  const callsign = normalizeCall(snap?.mycall ?? '')
  const callsignRef = useRef(callsign)
  callsignRef.current = callsign

  // The operator's chosen picture, ALREADY UPRIGHT (EXIF applied at load, before
  // anything measures it — orientations 5–8 change the aspect ratio, so a crop computed
  // before the rotation is a crop of a picture that does not exist). `packed` holds the
  // base64 RGB actually sent, and it is read straight back off the preview canvas, so
  // what the operator sees is what goes out — ID plate included.
  const srcRef = useRef<{ img: CanvasImageSource; w: number; h: number } | null>(null)
  const txCanvasRef = useRef<HTMLCanvasElement | null>(null)
  // The composer's body, for ✎ and ⧉ to bring into view (revealComposer).
  const composeRef = useRef<HTMLElement | null>(null)
  // WHETHER THE COMPOSER IS ON THE SCREEN: mounted, and not behind another tab of its place. Scrolled out of view
  // counts as there. Send is gray while it is not, so nothing goes out that the operator cannot see (2026-12-28). A
  // tab switch renders the board's cell and not this view, so the tab panel's own `hidden` is watched.
  const [composerThere, setComposerThere] = useState(false)
  const tabWatch = useRef<MutationObserver | null>(null)
  const composerMounted = useCallback((el: HTMLElement | null) => {
    composeRef.current = el
    tabWatch.current?.disconnect()
    const look = () => setComposerThere(composerOnScreen())
    look()
    const widget = el?.closest('.board-widget')
    if (!widget) return
    tabWatch.current = new MutationObserver(look)
    tabWatch.current.observe(widget, { attributeFilter: ['hidden'] })
    // composerOnScreen reads the ref alone, so the first render's is as good as the newest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // THE REPLY INSET: a received picture drawn small in a corner of the reply (sstvInset.ts). The
  // decoded picture lives in the ref renderTx reads; the state is what the composer row shows. It
  // survives a change of background picture on purpose, like the text overlays: replying is
  // "their picture, in mine", and the order the two are picked in is the operator's business.
  const insetRef = useRef<{ img: CanvasImageSource; w: number; h: number } | null>(null)
  /** The newest ⧉ or Remove; an older inset decode that finishes later commits nothing (insetFrom). */
  const insetGenRef = useRef(0)
  const [inset, setInset] = useState<{ call: string | null; mode: string; when: string } | null>(null)
  const [insetCorner, setInsetCorner] = useState<InsetCorner>(DEFAULT_INSET_CORNER)
  const insetCornerRef = useRef<InsetCorner>(DEFAULT_INSET_CORNER)
  insetCornerRef.current = insetCorner
  const [imageName, setImageName] = useState<string | null>(null)
  const [srcSize, setSrcSize] = useState<{ w: number; h: number } | null>(null)
  const [notice, setNotice] = useState<{ kind: 'error' | 'warn'; text: string } | null>(null)
  const [packed, setPacked] = useState<{
    slug: string
    width: number
    height: number
    b64: string
  } | null>(null)

  // Where the crop is centred in the source, NORMALISED — so changing mode preserves
  // the operator's framing intent across the aspect change instead of snapping back to
  // centre. Held in a ref, not state: the drag re-renders the canvas directly and a
  // state round-trip per pointermove would be a re-render per frame for nothing.
  const centreRef = useRef<CropCentre>(CENTRE)
  // Two ping-pong scratch canvases for the halving chain — allocated once, alternated so
  // a step never resizes the canvas the previous step is being read from.
  const scratchRef = useRef<HTMLCanvasElement[]>([])
  const scratch = (i: number) => {
    const s = scratchRef.current
    if (!s[i]) s[i] = document.createElement('canvas')
    return s[i]
  }

  /**
   * ⭐ THE COMPUTED AFFIRMATION — the operator's own text already carrying the ident.
   *
   * The same statement the #50 checkbox makes ("this picture already identifies me"),
   * reached from what the operator typed instead of from their word: if any overlay's
   * text contains the callsign, a plate on top of it is a SECOND copy of the same call,
   * covering artwork to repeat what the picture already says.
   *
   * ⚠️ THE BACKSTOP IS UNTOUCHED. This removes a duplicate ident, never the ident. With
   * no call-bearing text and no checkbox the plate is unconditional, and deleting that
   * text revives it on the same draw — nothing here can leave an over unidentified.
   *
   * Matched through the fold the crisp renderer applies (`normalizeOverlayText`) against
   * the fold the plate applies (`normalizeCall`, already done into `callsignRef`), so for
   * crisp text what is compared is exactly what the glyphs paint. The overlay font is a
   * superset of the ident font, so every character a normalised call can hold is
   * representable. Banner text is drawn raw and may be mixed case, which this uppercases
   * to match — a callsign is a callsign in either case. Where the two folds disagree the
   * error is toward DRAWING the plate (the 64-char cap, punctuation the ident font lacks),
   * which is the safe direction. The empty-callsign guard is load-bearing: `''` is
   * contained in every string, and Send refuses without a call anyway.
   *
   * ⚠️ FROM THE REFS, EVALUATED AT CALL TIME. `commitOverlays` mutates `overlaysRef` and
   * calls `renderTx` in the same tick, before React has re-rendered — a value derived
   * from the `overlays` state would be one edit stale, so the plate would survive the
   * very edit that retires it and the packed RGB would go out carrying both.
   */
  const overlayCarriesId = () =>
    callsignRef.current.length > 0 &&
    overlaysRef.current.some((it) => normalizeOverlayText(it.text).includes(callsignRef.current))

  /**
   * Whether the picture carries the ident without our plate: the operator's text spelling out the
   * call, or their word that the artwork shows it (#50). That word does NOT stand while a reply
   * inset is in the picture: the call lives somewhere in the artwork, where only the operator knows,
   * and the inset is drawn over the artwork, so it could be the thing covering it. Then the plate is
   * drawn anyway, after the inset. renderTx and sendImage both ask this, from the refs at call time,
   * so the backend (which re-burns the plate unless told the picture carries the ident) burns the same
   * plate the preview shows.
   */
  const idCarriedWithoutPlate = () => (idInImageRef.current && !insetRef.current) || overlayCarriesId()

  /**
   * Draw the picture the operator will transmit, and optionally pack it.
   *
   * THE ORDER IS THE WHOLE DESIGN: orient (done at load) → crop → resample → burn in
   * the ID → pack. The ID goes on last, in DESTINATION-raster coordinates, which is
   * what makes it both un-croppable (the drag moves the source behind a fixed frame,
   * and this writes after that) and legible (a callsign drawn at 4032 px and then
   * downscaled 12× becomes a sub-pixel grey smear — present in the bitmap, and not an
   * identification).
   *
   * `pack` is false during a drag: `getImageData` + base64 is 1.4 MB of string building
   * for PD-290 and has no business running per pointermove.
   */
  const renderTx = (slug: string, pack: boolean) => {
    const src = srcRef.current
    const canvas = txCanvasRef.current
    const m = MODE_BY_SLUG[slug]
    if (!src || !canvas || !m || src.w <= 0 || src.h <= 0) return
    canvas.width = m.width
    canvas.height = m.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const win = cropWindow(src.w, src.h, m.width, m.height, centreRef.current)
    const steps = halvingChain(win.sw, win.sh, m.width, m.height)
    // Fold the crop into the FIRST step's source rect: scaling anything outside the
    // crop would average in pixels that were going to be thrown away.
    let cur: CanvasImageSource = src.img
    let [sx, sy, sw, sh] = [win.sx, win.sy, win.sw, win.sh]
    for (let i = 0; i < steps.length - 1; i++) {
      const st = steps[i]
      const cv = scratch(i % 2)
      cv.width = st.w
      cv.height = st.h
      const sctx = cv.getContext('2d')
      if (!sctx) break
      // ⚠️ LOAD-BEARING. With smoothing off, "bilinear" is nearest-neighbour and the
      // halving chain becomes 4:1 decimation — strictly worse than one naive step.
      sctx.imageSmoothingEnabled = true
      sctx.drawImage(cur, sx, sy, sw, sh, 0, 0, st.w, st.h)
      cur = cv
      ;[sx, sy, sw, sh] = [0, 0, st.w, st.h]
    }
    ctx.imageSmoothingEnabled = true
    ctx.clearRect(0, 0, m.width, m.height)
    ctx.drawImage(cur, sx, sy, sw, sh, 0, 0, m.width, m.height)
    // The reply inset (the other station's picture in a corner): over the background, under the
    // text and the plate, so neither the operator's words nor the ident can be covered by it.
    const inset = insetRef.current
    if (inset) drawInset(ctx, m.width, m.height, inset, insetCornerRef.current)
    // Operator text overlays — BEFORE the plate, so the ident always draws over them:
    // an overlay can cover artwork (the operator's call), never the identification.
    drawOverlays(ctx, m.width, m.height, overlaysRef.current)
    // ⭐ THE STATION ID, after everything that could shrink or crop it away — unless this
    // picture already carries it: the operator's word that their artwork shows it (#50),
    // or their own overlay text spelling it out. Either way drawing ours would cover the
    // artwork that identifies them, to repeat what the image already says.
    // An inset in the picture overrides the word, as idCarriedWithoutPlate says.
    if (!idCarriedWithoutPlate()) {
      drawIdPlate(ctx, m.width, m.height, callsignRef.current)
    }

    if (!pack) return
    try {
      const data = ctx.getImageData(0, 0, m.width, m.height).data
      setPacked({ slug, width: m.width, height: m.height, b64: rgbToBase64(data, m.width * m.height) })
    } catch {
      pushToast(t('sstv.tx.pixels.failed'), 'error')
    }
  }

  // A canvas that is mounted again is blank (the pane was closed and came back, its board was switched), and a picture
  // loaded meanwhile was never drawn or packed: the loaded picture is drawn and packed again, so the preview and Send
  // hold the same one.
  const txCanvasMounted = useCallback((el: HTMLCanvasElement | null) => {
    txCanvasRef.current = el
    if (el) renderTx(modeSlugRef.current, true)
    // renderTx reads refs alone, so the first render's is as good as the newest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // rAF-coalesced redraw for the drag: at most one render per frame, no packing.
  const rafRef = useRef(0)
  const scheduleRender = () => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      renderTx(modeSlugRef.current, false)
    })
  }
  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  // Re-run whenever the mode changes and a picture is loaded — the preview and the
  // packed RGB must always match the dimensions the backend validates. Deliberately
  // from the ORIENTED FULL-RESOLUTION source, never from the previous crop: re-cropping
  // a crop compounds resample loss. The centre is kept and re-clamped for the new
  // aspect, which is why 320×256 → 800×616 (same 1.30 ratio) is a free resolution
  // change with identical framing.
  //
  // The callsign is a dependency too: an operator who fills in Settings → Station after
  // loading a picture must not be left holding a packed frame with no ident in it.
  useEffect(() => {
    if (srcRef.current) renderTx(modeSlug, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeSlug, callsign])

  /** Decode a file to something drawable. Asks for `imageOrientation: 'none'` first so
   *  the EXIF matrix is ours to apply; falls back through plain `createImageBitmap` and
   *  then an `<img>`, because the app runs on both WebKitGTK and WebView2 and neither
   *  the option's availability nor the default is something to bet the picture on.
   *  `effectiveOrientation` then MEASURES which of them happened. */
  const decodeImage = (file: File): Promise<{ img: CanvasImageSource; w: number; h: number } | null> => {
    const cib = (globalThis as { createImageBitmap?: (b: Blob, o?: unknown) => Promise<ImageBitmap> })
      .createImageBitmap
    const viaImg = () =>
      new Promise<{ img: CanvasImageSource; w: number; h: number } | null>((resolve) => {
        const url = URL.createObjectURL(file)
        const img = new Image()
        img.onload = () => {
          URL.revokeObjectURL(url)
          resolve({ img, w: img.naturalWidth || img.width, h: img.naturalHeight || img.height })
        }
        img.onerror = () => {
          URL.revokeObjectURL(url)
          resolve(null)
        }
        img.src = url
      })
    if (!cib) return viaImg()
    return cib(file, { imageOrientation: 'none' })
      .catch(() => cib(file))
      .then((bmp) => (bmp && bmp.width > 0 ? { img: bmp, w: bmp.width, h: bmp.height } : null))
      .catch(() => viaImg())
  }

  /** Rotate/mirror a decoded picture upright onto its own canvas, so everything
   *  downstream works in upright coordinates. Only reached for orientations 2–8 that
   *  the decoder did not already apply, so the common path allocates nothing. */
  const orientOnto = (
    d: { img: CanvasImageSource; w: number; h: number },
    orientation: number,
  ): { img: CanvasImageSource; w: number; h: number } => {
    const t = orientTransform(orientation, d.w, d.h)
    const cv = document.createElement('canvas')
    cv.width = t.w
    cv.height = t.h
    const ctx = cv.getContext('2d')
    if (!ctx) return d
    ctx.setTransform(t.m[0], t.m[1], t.m[2], t.m[3], t.m[4], t.m[5])
    ctx.drawImage(d.img, 0, 0)
    return { img: cv, w: t.w, h: t.h }
  }

  // #50: the operator's per-picture affirmation that the callsign is already IN the image (a
  // pre-made QSO card), so the plate should not be drawn over it. Deliberately per-image: it
  // resets on every load, and comes back ticked only for the SAME picture, by the hash of its
  // bytes (features/sstvIdInImage) — never by name, never carried onto a different picture,
  // which is exactly how an unidentified picture would go on the air.
  const [idInImage, setIdInImage] = useState(false)
  const idInImageRef = useRef(false)
  idInImageRef.current = idInImage
  /** The loaded picture's content key (null until one loads, or where the browser cannot hash). */
  const pictureKeyRef = useRef<string | null>(null)
  /** The newest picture load; an older one that finishes later commits nothing (loadImage). */
  const loadGenRef = useRef(0)
  // The tick says the picture shows THIS station's call. When the call changes under a loaded
  // picture (a profile switch), it is re-read from memory for the new call — so a card ticked
  // for one call is never left ticked under another.
  useEffect(() => {
    if (pictureKeyRef.current == null && !idInImageRef.current) return
    const remembered = idInImageRemembered(callsign, pictureKeyRef.current)
    if (remembered === idInImageRef.current) return
    setIdInImage(remembered)
    idInImageRef.current = remembered
    if (srcRef.current) renderTx(modeSlugRef.current, true)
    // Keyed on the call alone: the picture's own loads set the tick themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callsign])

  // Operator text overlays (text composed onto the picture). State drives the item strip;
  // the ref is what renderTx and the drag read — the same state+ref pairing as
  // idInImage, and for the same reason: the canvas redraws from source every frame, so
  // items are re-drawn declaratively, never painted once. Items survive an image change
  // on purpose (positions are normalised): swapping the background under a composed CQ
  // card is a workflow, not an accident. They do NOT survive a remount — template
  // save/recall is the planned v2, not a side effect.
  const [overlays, setOverlays] = useState<OverlayItem[]>([])
  // Seeded FROM the state, not with a second `[]`: the sync below is identity-based, so the
  // two must start as the same array or the first render would leave them out of step.
  const overlaysRef = useRef<OverlayItem[]>(overlays)
  // ⚠️ SYNC ON A REAL STATE CHANGE, NEVER ON EVERY RENDER — a bare
  // `overlaysRef.current = overlays` here silently broke dragging (operator report,
  // 2026-08-18: "it continues to snap back to the centre after dragging").
  //
  // This ref is the ONE of the three here that is also written IMPERATIVELY: the pointer-move
  // handler rewrites it per frame and only lands it in state on release, deliberately, so a
  // drag costs no React render per frame. But this component re-renders on every `snap` poll,
  // and an unconditional assignment during render then threw the in-flight drag away and put
  // the item back where the last committed state had it — its birth position, i.e. the centre.
  // Releasing committed that clobbered ref, so the snap-back was permanent, not visual.
  //
  // Comparing identity makes the sync respond to an actual state change instead of to the
  // render count, so an unrelated re-render cannot outrun the drag. `idInImageRef` and
  // `selectedOvRef` below keep the plain form on purpose: they are only ever written through
  // setState, so re-assigning them every render is always a no-op. The keyboard nudge is safe
  // for the same reason — it goes through `commitOverlays`, which writes state every press.
  const overlaysSynced = useRef<OverlayItem[]>(overlays)
  if (overlaysSynced.current !== overlays) {
    overlaysRef.current = overlays
    overlaysSynced.current = overlays
  }
  const [selectedOv, setSelectedOv] = useState<string | null>(null)
  const selectedOvRef = useRef<string | null>(null)
  selectedOvRef.current = selectedOv
  /** Banner text width via the transmit canvas's own context — the one measurer that
   *  matches what fillText will actually lay down. Crisp items never call it. */
  const measureBanner: BannerMeasure = (text, px) => {
    const ctx = txCanvasRef.current?.getContext('2d')
    if (!ctx || typeof ctx.measureText !== 'function') return text.length * px * 0.6
    ctx.font = `bold ${px}px system-ui, sans-serif`
    return ctx.measureText(text).width
  }
  const commitOverlays = (next: OverlayItem[]) => {
    overlaysRef.current = next
    setOverlays(next)
    renderTx(modeSlugRef.current, true)
  }
  const addOverlay = (item: OverlayItem) => {
    setSelectedOv(item.id)
    commitOverlays([...overlaysRef.current, item])
  }
  const updateOverlay = (id: string, patch: Partial<OverlayItem>) => {
    commitOverlays(overlaysRef.current.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }
  /** The Reply preset's other-station call: the newest FSK ID the decoder has heard
   *  (the gallery is newest-first). Live QSO data with zero configuration. */
  const lastHeardCall = gallery.find((g) => g.fskId)?.fskId ?? null

  /** Says how it went: ✎ brings the composer on screen only for a picture that loaded. */
  const loadImage = async (file: File): Promise<'loaded' | 'superseded' | { refused: string }> => {
    // THIS LOAD'S GENERATION. Every await below is a point where the operator may already have
    // picked another picture; a load that has been superseded commits nothing — not the picture,
    // not a notice, and above all not a tick. Without it, a slow unticked picture landing after
    // a fast remembered card could be shown under the card's tick and go out with no plate.
    const gen = ++loadGenRef.current
    const superseded = () => gen !== loadGenRef.current
    setIdInImage(false)
    idInImageRef.current = false
    setNotice(null)
    // Header only, through Blob.slice — a 100 MB file must not land in memory just to
    // be refused for being 100 MB.
    let head = new Uint8Array(0)
    try {
      head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer())
    } catch {
      /* no Blob.slice/arrayBuffer here — fall through and let the decoder answer */
    }
    if (superseded()) return 'superseded'
    const kind = sniffImageKind(head)
    const refusal = refusalFor(kind)
    if (refusal) {
      // Keep the previous picture and its crop loaded: a refusal must not also cost the
      // operator the framing they had already set up.
      setNotice({ kind: 'error', text: refusal })
      return { refused: refusal }
    }
    const decoded = await decodeImage(file)
    if (superseded()) return 'superseded'
    if (!decoded || decoded.w <= 0 || decoded.h <= 0) {
      const refused =
        kind === 'unknown' && head.length >= 4
          ? t('sstv.tx.notice.notImage', { magic: magicHex(head) })
          : t('sstv.tx.notice.damaged')
      setNotice({ kind: 'error', text: refused })
      return { refused }
    }
    const mp = (decoded.w * decoded.h) / 1e6
    if (mp > MAX_MEGAPIXELS) {
      const refused = t('sstv.tx.notice.tooLarge', {
        w: decoded.w,
        h: decoded.h,
        mp: mp.toFixed(0),
      })
      setNotice({ kind: 'error', text: refused })
      return { refused }
    }

    // The picture's content key, for the remembered "already shows my callsign" tick. Taken
    // only once the picture is accepted (the decode above has read the whole file already).
    const key = await pictureKey(file)
    if (superseded()) return 'superseded'

    // ⭐ ORIENTATION FIRST, and only when the decode did not already do it.
    const tag = readExifOrientation(head)
    // The probe tells us whether THIS engine applied EXIF orientation during the decode —
    // the only way to get orientation 3 (upside down) right, which changes no dimensions
    // and so is invisible to the size comparison. Cached, so this awaits real work once.
    const decoderApplies = await probeDecoderAppliesOrientation()
    if (superseded()) return 'superseded'
    const eff = effectiveOrientation(tag, readIntrinsicSize(head), { w: decoded.w, h: decoded.h }, decoderApplies)
    srcRef.current = eff === 1 ? decoded : orientOnto(decoded, eff)
    centreRef.current = CENTRE
    setSrcSize({ w: srcRef.current.w, h: srcRef.current.h })
    setImageName(file.name)
    pictureKeyRef.current = key
    // The tick is SET from memory as the picture is committed, true OR false — never only
    // switched on: ticked before for this very picture under this very call, it is ticked again
    // (and drawn without the plate, below); anything else is unticked, whatever the box said.
    const remembered = idInImageRemembered(callsignRef.current, key)
    setIdInImage(remembered)
    idInImageRef.current = remembered
    if (kind === 'gif') {
      setNotice({ kind: 'warn', text: t('sstv.tx.notice.gif') })
    }
    renderTx(modeSlugRef.current, true)
    return 'loaded'
  }

  /** Gallery → the reply's inset. The same fetch bridge as ✎ Edit & resend, then the ordinary
   *  decoder; the picture is the background of nothing, so no crop, no orientation (our own
   *  gallery files carry no EXIF) and no ident question arise. */
  const insetFrom = async (g: SstvGalleryEntry) => {
    const driving = drivesAnotherStation()
    const src = assetUrl(g.path)
    if (!src && !driving) return
    // THIS CLICK'S GENERATION, as loadImage keeps one: a Remove or another ⧉ while this picture is
    // fetched and decoded supersedes it, and a superseded decode commits nothing (and is closed).
    const gen = ++insetGenRef.current
    await withErrorToast(async () => {
      const buf = driving ? await stationPictureBytes(g.path) : await (await fetch(src!)).arrayBuffer()
      if (gen !== insetGenRef.current) return
      const name = g.path.split(/[\\/]/).pop() ?? 'received-image'
      const decoded = await decodeImage(new File([buf], name))
      if (gen !== insetGenRef.current) {
        if (decoded) closeImage(decoded.img)
        return
      }
      if (!decoded || decoded.w <= 0 || decoded.h <= 0) {
        if (decoded) closeImage(decoded.img)
        pushToast(t('sstv.tx.inset.failed'), 'error')
        return
      }
      if (insetRef.current) closeImage(insetRef.current.img)
      insetRef.current = decoded
      setInset({ call: g.fskId ?? null, mode: g.mode, when: fmtUtc(g.finishedUtc) })
      renderTx(modeSlugRef.current, true)
      announce(t('sstv.tx.inset.added'))
      revealComposer()
    }, t('sstv.tx.inset.failed'))
  }
  const removeInset = () => {
    insetGenRef.current++
    if (insetRef.current) closeImage(insetRef.current.img)
    insetRef.current = null
    setInset(null)
    renderTx(modeSlugRef.current, true)
  }
  const pickInsetCorner = (c: InsetCorner) => {
    insetCornerRef.current = c
    setInsetCorner(c)
    renderTx(modeSlugRef.current, true)
  }

  // ---------------------------------------------------------------------------
  // DRAG TO ADJUST. The destination frame is fixed and the SOURCE moves behind it —
  // the preview IS the output raster, so the frame can never move or resize. Pointer
  // events rather than HTML5 drag: the app runs `dragDropEnabled: false` (0.15.1, so
  // WebView2's OS handler stops eating HTML5 drag events), the drop zone's HTML5
  // handlers are the one thing that config exists to keep alive, and a second HTML5
  // drag inside it would fight them for the same events. Pointer events also give
  // touch and pen for free.
  // ---------------------------------------------------------------------------
  const dragRef = useRef<{
    id: number
    x: number
    y: number
    scale: number
    /** Which gesture owns this pointer: the crop (source moves behind the frame) or a
     *  text overlay (the item moves over it). Decided ONCE at pointerdown by hit-test,
     *  so the two gestures share the canvas without ever fighting mid-drag. */
    kind: 'crop' | 'overlay'
    itemId?: string
  } | null>(null)
  const axis = srcSize && txMode ? freeAxis(srcSize.w, srcSize.h, txMode.width, txMode.height) : 'none'

  const onPreviewPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!srcRef.current || !txMode) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    // Measured, not assumed: the preview is CSS-scaled, so a drag in CSS pixels has to
    // be divided by that scale or it moves the picture by the wrong amount. This is the
    // classic "the drag feels three times too fast".
    const scale = el.width > 0 && rect.width > 0 ? rect.width / el.width : 1
    // Overlay first: a press ON an item selects and drags it; a miss is the crop drag
    // exactly as before (and clears the selection, so arrows go back to the crop).
    const rx = (e.clientX - rect.left) / scale
    const ry = (e.clientY - rect.top) / scale
    const hit = hitTest(overlaysRef.current, rx, ry, el.width, el.height, measureBanner)
    if (hit) {
      setSelectedOv(hit.id)
      el.setPointerCapture?.(e.pointerId)
      dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, scale, kind: 'overlay', itemId: hit.id }
      return
    }
    if (selectedOvRef.current) setSelectedOv(null)
    if (axis === 'none') return
    el.setPointerCapture?.(e.pointerId)
    dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, scale, kind: 'crop' }
  }

  const onPreviewPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current
    const src = srcRef.current
    if (!d || d.id !== e.pointerId || !src || !txMode) return
    if (d.kind === 'overlay') {
      const dx = (e.clientX - d.x) / d.scale
      const dy = (e.clientY - d.y) / d.scale
      overlaysRef.current = overlaysRef.current.map((it) =>
        it.id === d.itemId ? moveItem(it, dx, dy, txMode.width, txMode.height) : it,
      )
      d.x = e.clientX
      d.y = e.clientY
      scheduleRender()
      return
    }
    centreRef.current = dragCentre(
      src.w,
      src.h,
      txMode.width,
      txMode.height,
      centreRef.current,
      e.clientX - d.x,
      e.clientY - d.y,
      d.scale,
    )
    d.x = e.clientX
    d.y = e.clientY
    scheduleRender()
  }

  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    dragRef.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    // An overlay drag mutated the ref per-frame; land it in state so the strip agrees.
    if (d.kind === 'overlay') setOverlays(overlaysRef.current)
    // Pack once, at the end — this is where the expensive read happens.
    renderTx(modeSlugRef.current, true)
  }

  /** Arrows nudge one target-raster pixel, shift ten. Non-negotiable: this app's
   *  accessibility stance is always-on, and a pointer-only crop is unusable with a
   *  screen reader or without a mouse. With a text overlay selected the same keys move
   *  the ITEM (Delete removes it, Esc hands the keys back to the crop) — one keyboard
   *  model for both gestures, switched by the selection the way the pointer is by the
   *  hit-test. */
  const onPreviewKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const src = srcRef.current
    if (!src || !txMode) return
    const step = e.shiftKey ? 10 : 1
    const d: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    }
    const sel = selectedOvRef.current
    if (sel) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setSelectedOv(null)
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        setSelectedOv(null)
        commitOverlays(overlaysRef.current.filter((it) => it.id !== sel))
        return
      }
      const mv = d[e.key]
      if (mv) {
        e.preventDefault()
        commitOverlays(
          overlaysRef.current.map((it) =>
            it.id === sel ? moveItem(it, -mv[0], -mv[1], txMode.width, txMode.height) : it,
          ),
        )
        return
      }
    }
    if (e.key === 'Home') {
      e.preventDefault()
      centreRef.current = CENTRE
      renderTx(modeSlugRef.current, true)
      return
    }
    const mv = d[e.key]
    if (!mv) return
    e.preventDefault()
    centreRef.current = nudgeCentre(src.w, src.h, txMode.width, txMode.height, centreRef.current, mv[0], mv[1])
    renderTx(modeSlugRef.current, true)
  }

  /** Double-click re-centres — the one-gesture way back to the default framing. */
  const recentre = () => {
    if (!srcRef.current) return
    centreRef.current = CENTRE
    renderTx(modeSlugRef.current, true)
  }

  const changeMode = (slug: string) => {
    userPickedMode.current = true
    setModeSlug(slug)
  }

  // Set the moment this dock's Stop fires (`stopTx`): it says "stopped" itself, so the end it
  // causes is not announced a second time when the engine reports it. A new picture clears it.
  const ownStop = useRef(false)
  const sendImage = async () => {
    // Read off the page at the click, not from the last render: the button is gray by then, and says the same.
    if (!sending && !composerOnScreen()) return pushToast(t('sstv.tx.send.paneAway'), 'info')
    if (!packed || sending) return
    // WHAT THESE PIXELS SAY, TAKEN WITH THEM. `packed` is the raster of the click; the affirmation
    // that travels with it (below) and the preset calls it carries must be the same click's, not
    // whatever a picture loaded during the awaits below has set since — a remembered card landing
    // while the mode switch is pending would otherwise send THESE pixels with ITS tick.
    const idCarried = idCarriedWithoutPlate()
    const overlayCalls = overlaysRef.current.flatMap((o) => (o.call ? [o.call] : []))
    // ⚠️ NO CALLSIGN, NO TRANSMISSION. The picture IS the identification here, so an
    // empty call is not a cosmetic gap. The backend refuses the same way and is the
    // authority — this is the half that says so before the operator clicks.
    if (!callsign) {
      // The refusal carries its own fix: this fires on the Send click, so a path to read and
      // navigate by hand is a worse answer than the button the toast bus already supports.
      pushToast(
        t('sstv.tx.send.noCallsign'),
        'error',
        6000,
        onOpenSettings
          ? {
              action: () => onOpenSettings('operator-radio'),
              actionLabel: t('sstv.tx.send.noCallsign.action'),
            }
          : {},
      )
      return
    }
    // THE RADIO HAS THE MIC (operator ruling, 2026-10-04, "Refuse like the voice keyer"). With
    // Nexus's own Flex client and native audio on, Phone at the shack takes the radio's own mic
    // while the picture goes out over DAX, so the radio would ignore the picture and the mic would
    // carry the over. Nothing is sent, so nothing keys; the engine refuses the same send.
    if (snapRef.current?.radio.flexRadioHasMic) {
      pushToast(t('sstv.tx.send.radioHasMic'), 'error', 6000)
      return
    }
    const m = MODE_BY_SLUG[packed.slug]
    // Soft ISS guard: 145.800 and 437.550 are the ISS SSTV DOWNLINKS — transmit there only for
    // a sanctioned ARISS uplink event, never by accident. The frequency is a CONSTANT and is
    // interpolated into the prompt: a dial reading written inside a translatable sentence is
    // one decimal comma away from naming a different channel.
    const dial = snapRef.current?.radio.dialMhz
    // The window covers the ISS's worst-case Doppler on each band, since a Satellites hold
    // steers the dial off the nominal: ±3.7 kHz at 2 m (10 kHz kept), ±11.2 kHz at 70 cm (12.5).
    const downlink =
      dial == null
        ? undefined
        : ISS_SSTV_DOWNLINKS_MHZ.find((f) => Math.abs(dial - f) <= (f > 400 ? 0.0125 : 0.01))
    if (downlink != null) {
      // ⚠️ SAME GUARD, WORKING MECHANISM. `window.confirm` is inert in this webview, so on macOS
      // this read false every time and SSTV could not be sent on 145.800 AT ALL. It failed closed,
      // so the downlink was never transmitted on by accident — the loss was the sanctioned ARISS
      // uplink case, not the protection. `confirmDialog` also resolves false with no host mounted,
      // so the refusal survives the change; the question and its frequency are untouched.
      const ok = await confirmDialog({
        title: t('sstv.tx.iss.confirm', { freq: downlink.toFixed(3) }),
        confirmLabel: t('sstv.tx.send.label'),
        danger: true,
      })
      if (!ok) return
    }
    void withErrorToast(async () => {
      // Human-initiated: force Phone (USB/LSB) so SSTV rides the phone segment,
      // WITHOUT a QSY (followFreq=false). Then hand the packed image to the gated
      // backend — nothing keys until the radio loop takes it behind every gate.
      //
      // ⭐ ONLY WHEN WE ARE NOT ALREADY IN PHONE, and that condition is the second half of
      // the FM-SSTV bug (FTDX10 + IC-9700, 2026-08-12). `set_operating_mode` treats every
      // call as ENTERING a section, so it clears the FM-channel hold — the one authority
      // that makes a 144.500 preset (or any custom FM dial picked in this cockpit) command
      // FM. Pressing Send therefore destroyed the hold one call before queueing the image,
      // and the picture went out on an SSB submode. Already being in Phone is the normal
      // case: `sstv_tune` claims Phone when the channel is picked, and `sstv_tx_gate`
      // refuses a send from any other section anyway — so this call is a convenience whose
      // side effect was doing real damage.
      //
      // The rest of the sequence is deliberately unchanged: when we DO switch, the drive is
      // applied AFTER (set_operating_mode re-applies the section's power ceiling) and the
      // refreshed snapshot is published.
      if (snapRef.current?.radio.operatingMode !== 'phone') {
        const s1 = await setOperatingMode('phone', false)
        onSnap?.(s1)
      }
      // The operator's SSTV drive, when they have set one. AFTER the mode switch, because
      // set_operating_mode re-applies that mode's power ceiling; before the send, because this
      // is the level the picture goes out at. `set_rf_power` clamps to the Phone ceiling, so
      // this can only lower power past the cap, never raise it past one. Skipped when the
      // slider was moved this session — that value already reached the rig on the move — and
      // skipped entirely when the setting is blank, which is the shipped behaviour unchanged.
      // A power command that fails must not block a send.
      if (!powerTouched.current && txPowerPct != null) {
        await setRfPower(Math.min(100, Math.max(0, Math.round(txPowerPct))) / 100, true).catch(() => {})
      }
      // ⭐ THE AFFIRMATION HAS TO TRAVEL. `Engine::sstv_send` re-burns the plate into the
      // pixels it is handed unless this flag is set, so the COMPUTED form of the same
      // statement the #50 checkbox makes — the operator's own text already spells out
      // their call — has to reach it too, or the preview and the wire disagree. Delete
      // that text and the plate is back, here and in the preview, on the same draw.
      return sstvSend(
        packed.b64,
        packed.width,
        packed.height,
        packed.slug,
        idCarried,
        overlayCalls,
      ).catch((e) => {
        const radio = snapRef.current?.radio
        toastRefusal(e, radio && txOtherDialWords(radio), { what: t('sstv.tx.send.failed') })
        return null
      })
    }, t('sstv.tx.send.failed')).then((s) => {
      if (s) {
        ownStop.current = false // a new picture: its end is said afresh
        setSstv(s)
        if (s.sending)
          announce(t('sstv.tx.announce.sending', { mode: m?.name ?? packed.slug }), {
            assertive: true,
          })
      }
    })
  }

  const stopTx = () => {
    ownStop.current = true
    void sstvStop()
      .then((s) => {
        setSstv(s)
        // ⚠️ NOT MIGRATED — this is what the STOP control says when it fires, and Stop is
        // SSTV's stop-line census. It moves with the button, in the transmit-path batch.
        announce('SSTV transmit stopped', { assertive: true })
      })
      .catch(() => {
        ownStop.current = false
      })
  }

  // ⛔ HOW A PICTURE ENDED, SAID ONCE as it stops sending: "finished" only for a picture that
  // played out (one that did not was never finished).
  //  • This dock's Stop has already said "stopped", the moment it fired.
  //  • A picture the engine dropped or cut short shows its warning line, an alert that says why.
  //  • A picture that played out still shows its whole key-down elapsed: the radio loop stamps
  //    played = total on the tick the picture ends, and every early end clears it (Stop, TX Off,
  //    Stop TX, a halt, the loop's own cut). Read from the progress rather than from a field of
  //    its own because the Remote page renders this view too, and its sample carries the
  //    progress but never the notice.
  //  • Any other end came early: "stopped", never "finished".
  const txNotice = sstv?.txNotice
  const playedOut =
    (sstv?.txTotalSecs ?? 0) > 0 && (sstv?.txElapsedSecs ?? 0) >= (sstv?.txTotalSecs ?? 0)
  const wasSending = useRef(false)
  useEffect(() => {
    if (wasSending.current && !sending) {
      if (ownStop.current) ownStop.current = false
      else if (txNotice) {
        // The warning line beside Send is the announcement.
      } else if (playedOut) announce(t('sstv.tx.announce.finished'))
      else announce(t('sstv.tx.announce.stopped'), { assertive: true })
    }
    wasSending.current = sending
  }, [sending, txNotice, playedOut])

  const txProgressPct = Math.round((sstv?.txProgress ?? 0) * 100)
  const txRemaining = Math.max(0, (sstv?.txTotalSecs ?? 0) - (sstv?.txElapsedSecs ?? 0))
  // `SSTV` is the mode's own name — the fallback when neither the engine nor the picker has
  // one yet — and stays in the code.
  const txStatus = t('sstv.tx.progress', {
    mode: sstv?.txMode ?? txMode?.name ?? SSTV,
    clock: fmtClock(txRemaining),
  })
  // The header badge: the mode's name, plus whichever SSTV mode is on the air or arriving.
  // Tokens throughout, assembled here rather than in the JSX.
  const modeBadge =
    sending && sstv?.txMode
      ? `${SSTV} · ${TX_PLATE} ${sstv.txMode}`
      : inFlight && sstv?.mode
        ? `${SSTV} · ${sstv.mode}`
        : SSTV
  // ⭐ #191 — THE POINTER TO A SWITCH THAT ALREADY SHIPPED, PUT WHERE THE REPORT WAS WRITTEN.
  //
  // F4CYH watched an IC-7300 and an IC-7100 drop out of USB-D between pictures and asked for
  // the mode to be held, the way FT and RTTY hold it. 1.13.0 shipped exactly that switch, per
  // radio — and it lives in Settings ▸ Radio ▸ Rig & CAT ▸ Advanced, a COLLAPSED group the same
  // operator had already failed to find a different switch inside ("i did not notice the arrow
  // for 'advanced' to expand the view"). A capability nobody can find is a capability that does
  // not exist, and a second operator hit the identical wall on Discord the same week.
  //
  // It is a LINK, never a second copy of the setting: the switch is per radio and its hint
  // carries a warning about going back to voice with the receiver running, neither of which
  // survives being duplicated into a cockpit. `SettingsGroup` opens the disclosure it is
  // targeted at (the mechanism Issue #62 produced), so the switch is on screen on arrival
  // rather than one more click away.
  //
  // Shown only while the receiver is ARMED and the hold is OFF — the exact state in which the
  // radio does the thing being complained about. With the receiver stopped the switch does
  // nothing at all, so offering it there would promise the reporter's OTHER ask (hold it while
  // the tab is merely open), which is still open and is not this.
  const dataModeSignpost =
    onOpenSettings && armed && holdDataSubmode === false ? (
      <span className="sstv-datamode-hint">
        {t('sstv.dataMode.drops')}{' '}
        <button
          type="button"
          className="settings-linkbtn"
          onClick={() => onOpenSettings('rig-advanced')}
        >
          {t('sstv.dataMode.action')}
        </button>
      </span>
    ) : null

  // The header shift readout, when the arriving picture says the dial is off frequency.
  const hedrShiftHz = Math.round(sstv?.hedrShiftHz ?? 0)
  const tuneOff = `${hedrShiftHz > 0 ? '+' : ''}${hedrShiftHz}`

  // The transmit preview's accessible name: ONE WHOLE SENTENCE PER FRAMING STATE, never a
  // stem plus three tails — the crop instruction names the axis that is actually free, and
  // a language that orders that clause differently needs the whole sentence to move. The
  // overlay clause is its own statement and is interpolated whole, carrying its separator.
  const previewVals = {
    w: packed?.width ?? 0,
    h: packed?.height ?? 0,
    overlays: overlays.length ? t('sstv.tx.preview.aria.overlays') : '',
  }
  const previewAria = !packed
    ? t('sstv.tx.preview.aria.empty')
    : axis === 'none'
      ? t('sstv.tx.preview.aria.fits', previewVals)
      : axis === 'x'
        ? t('sstv.tx.preview.aria.cropX', previewVals)
        : t('sstv.tx.preview.aria.cropY', previewVals)

  // The one pane region: one column group, so it fills at every width (see the region below).
  const { ref: panesRef } = useRegionCols<HTMLDivElement>(1, true)
  // THE BOARD FRAME's own state (`framed`): the head's stored heights, and the factory board as this window's ⊞ Panels
  // list has it (the view's own panel record, by SSTV's pane ids).
  const [headFill] = useHeadFill(SSTV_HEAD_FILL_KEY)
  const shownKey = SSTV_PANEL_IDS.filter((id) => shown(id)).join(',')
  // The factory board as this window shows it: less the widgets of the entries `ticked` says are off.
  const factoryBoardOf = (ticked: (id: SstvPanelId) => boolean) => {
    const hidden = new Set(SSTV_PANEL_IDS.filter((id) => !ticked(id)).map((id) => SSTV_WIDGET_OF[id]))
    return withHeadFill(digitalBoardShown(SSTV_BOARD, (w) => !hidden.has(w)), headFill)
  }
  const ownBoard = digitalBoard.own
  const board = useMemo(
    // A board of the operator's own is drawn as it is stored: nothing in this window's record takes a pane off it.
    () => (ownBoard ? withHeadFill(ownBoard, headFill) : factoryBoardOf(shown)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownKey, headFill, ownBoard],
  )
  // The first change to the factory board: the board on screen with one entry flipped, or null where that changes
  // nothing on it.
  digitalBoard.drawn.current = board
  digitalBoard.factoryWith.current = (tick, on) => {
    const changed = factoryBoardOf((id) => (id === tick ? on : shown(id)))
    return JSON.stringify([changed.layouts, changed.head]) === JSON.stringify([board.layouts, board.head]) ? null : changed
  }

  // THE PARTS THE VIEW AND ITS BOARD FRAME BOTH DRAW: one element each, so the two forms share every handler.
  const rxControls = <>
          <label className="cw-wpm" title={t('sstv.header.slant.title')}>
            <span>{t('sstv.header.slant.label')}</span>
            <input
              type="range"
              min={-50}
              max={50}
              defaultValue={0}
              disabled
              aria-label={t('sstv.header.slant.aria')}
            />
          </label>
          <button
            type="button"
            className={`sstv-arm${armed ? ' on' : ''}`}
            aria-pressed={armed}
            onClick={toggleArm}
            title={armed ? t('sstv.arm.on.title') : t('sstv.arm.off.title')}
          >
            {armed ? t('sstv.arm.on.label') : t('sstv.arm.off.label')}
          </button>
          {/* #202 — MANUAL RECEIVE START. A receiver control, beside Arm, because that is
              what it is: it starts a decode rather than a transmission, so THE STOP LINE
              does not reach it and it carries no ⊞ id (this header has none at all).
              Both halves are one act — pick the mode, press the button — and nothing in
              the audio can press it, which is the whole of "zero false starts". */}
          <label className="cw-wpm" title={t('sstv.manualRx.title')}>
            <span>{t('sstv.manualRx.label')}</span>
            <select
              value={manualMode}
              aria-label={t('sstv.manualRx.mode.aria')}
              onChange={(e) => setManualMode(e.target.value)}
            >
              {TX_MODE_GROUPS.map((g) => {
                const rows = SSTV_RX_MODES.filter((m) => m.group === g)
                return rows.length === 0 ? null : (
                  <optgroup key={g} label={g}>
                    {rows.map((m) => (
                      <option key={m.slug} value={m.slug}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                )
              })}
            </select>
          </label>
          <button
            type="button"
            className="cw-macro sstv-manual-rx"
            onClick={manualStart}
            title={t('sstv.manualRx.start.title')}
          >
            {t('sstv.manualRx.start.label')}
          </button>
    </>
  const rotorEl = <>
          <RotorStrip
            active={active}
            onOpenSettings={onOpenSettings}
            targetCall={lastHeardCall}
            onPointAt={rotorPointAt()}
          />
    </>
  const liveEl = <>
          <div className="sstv-live">
            {preview && (
              <canvas
                ref={canvasRef}
                className="sstv-live-canvas"
                // Integer-step width (never fractional — census #9) except the one
                // sanctioned yield: a stage shorter than the native decode gets the
                // width that fits its height (sstvImageWidth), and the CSS min(100%)
                // still yields on the width axis. Unset until the first real
                // measurement: the sheet's 480px (3×) default holds.
                style={
                  imgW != null
                    ? ({ '--sstv-img-w': `${imgW}px` } as React.CSSProperties)
                    : undefined
                }
              />
            )}
            <div className="sstv-live-caption" role="status">
              {caption}
              {/* The one thing the spectrum would have shown that the picture
                  cannot: whether the radio is on frequency. Free — the decoder
                  already derives it from the VIS leader and used it only for
                  diagnostics. Hidden below ±10 Hz, which is not worth a glance. */}
              {Math.abs(sstv?.hedrShiftHz ?? 0) >= 10 && (
                <span className="sstv-tuneoff">
                  {t('sstv.caption.tuneOff', { hz: tuneOff })}
                </span>
              )}
              {dataModeSignpost}
            </div>
          </div>
    </>
  const bandWaterfall = (
            <Waterfall
              {...closeProps('scope')}
              paneTitle={sstvPanelLabels().scope}
              zoomKey="nexus.waterfall.sstv.zoom"
              theme={theme}
              active={active}
              rowMs={50} // live band instrument — rig-scope cadence, not the FT slot default
              keepRowRemainder // even 50 ms rows, as RTTY's: 3 or 4 frames in turn, never always 4
              // NO `txHolds` — deliberately, do not add it. Scottie DX is ~4.5 minutes of
              // continuous keying, and a picture that stops for that long is exactly what field
              // reports (2026-08-17) called "the waterfall stops". See the prop's doc in Waterfall.tsx.
              transmitting={snap?.radio.transmitting ?? false}
              passbandHz={snap?.radio.filterWidthHz ?? null}
              passbandMode={snap?.radio.rigMode || snap?.radio.sideband}
              // #230: a Scottie DX over is ~4.5 minutes of held picture — and a tune carrier
              // holds it the same way (see RttyCockpit's note).
              keyed={sending || (snap?.radio.tuning ?? false)}
              rxOffsetHz={0}
              txOffsetHz={0}
              hint={t('sstv.waterfall.hint')}
            />
  )
  const bandEl = <>
          <div className="sstv-band">
            {bandWaterfall}
            {/* The guidance stays on screen. A waterfall shows you the band but
                does not tell you WHERE to point the radio, and this view is often
                the first place a new operator lands.

                ⭐ AND IT SAYS WHETHER THE APP IS HEARING ANYTHING. This line used to
                be one of two fixed strings, so "the receiver was never started",
                "the capture device is dead", "the input is silent" and "that mode
                cannot be decoded" all looked the same — which is how an operator
                with a strong signal on the waterfall spent two sessions unable to
                tell what was wrong. `sstvDecodeStatus` has the ladder.

                ⚠️ NOT a live region — it rewrites the age of the last picture once a
                second, and aria-live would read the whole paragraph out again every
                time. State CHANGES are announced instead (see `spokenRx` above). */}
            <div className={`sstv-band-caption rx-${rx.state}`}>
              {rx.text}
              {/* The two audio faults are the ones with a fix in Settings, and the operator is
                  looking straight at this line when they hit one — so the trip to the device
                  pickers is a click from here rather than a path to go find. */}
              {onOpenSettings && (rx.state === 'nocapture' || rx.state === 'silent') && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() => onOpenSettings('audio')}
                  >
                    {t('sstv.rx.openAudio')}
                  </button>
                </>
              )}
              {dataModeSignpost}
            </div>
          </div>
    </>
  const galleryPane = built('gallery') ? (
        <CockpitPaneFrame
          title={t('sstv.panel.gallery')}
          paneId="gallery"
          {...closeProps('gallery')}
          // #130: open the folder the pictures are saved in.
          // From afar the station's file manager is out of reach: save its pictures here instead.
          actions={
            drivesAnotherStation() ? (
              <ShackFilesSave folder="sstv" className="cockpit-popout sstv-gallery-reveal" />
            ) : (
              <button
                type="button"
                className="cockpit-popout sstv-gallery-reveal"
                title={t('sstv.gallery.reveal.title')}
                onClick={() => void withErrorToast(() => revealSstvGallery(), t('sstv.gallery.reveal.failed'))}
              >
                {t('sstv.gallery.reveal.label')}
              </button>
            )
          }
        >
          {gallery.length > 0 && (
            <div className="sstv-gallery-tools" role="toolbar" aria-label={t('sstv.gallery.select.toolbar')}>
              <button type="button" className="cockpit-popout" onClick={() => setPicked(new Set(gallery.map((g) => g.path)))}>
                {t('sstv.gallery.select.all')}
              </button>
              {pickedNow.length > 0 && (
                <>
                  <button type="button" className="cockpit-popout" onClick={() => setPicked(new Set())}>
                    {t('sstv.gallery.select.clear')}
                  </button>
                  <button type="button" className="cockpit-popout sstv-gallery-delete-selected" onClick={() => void deleteSelected()}>
                    {t('sstv.gallery.deleteSelected.label', { count: pickedNow.length })}
                  </button>
                </>
              )}
            </div>
          )}
          <div className="sstv-gallery-grid">
            {gallery.length === 0 ? (
              <div className="sstv-gallery-empty">{t('sstv.gallery.empty')}</div>
            ) : (
              gallery.map((g) => (
                <figure key={g.path} className={picked.has(g.path) ? 'sstv-thumb picked' : 'sstv-thumb'} title={g.path}>
                  <ReceivedThumb entry={g} />
                  {/* Always shown, unlike ✕ and ✎: the ticks are what the operator checks before
                      pressing Delete selected. A real checkbox, so Tab and Space reach it. */}
                  <input
                    type="checkbox"
                    className="sstv-thumb-pick"
                    checked={picked.has(g.path)}
                    onChange={() => togglePicked(g.path)}
                    aria-label={t('sstv.gallery.select.one.aria', { mode: g.mode, when: fmtUtc(g.finishedUtc) })}
                  />
                  {/* Irreversible — a received picture is the only copy of something somebody
                      sent you, and there is no re-download. Confirmed before it happens, but a
                      plain confirm rather than the Logbook's type-the-word dialog: one image is
                      not a whole logbook, and ceremony out of proportion to the act just teaches
                      people to click through it. */}
                  <button
                    type="button"
                    className="sstv-thumb-del"
                    aria-label={t('sstv.gallery.delete.aria', {
                      mode: g.mode,
                      when: fmtUtc(g.finishedUtc),
                    })}
                    title={t('sstv.gallery.delete.title')}
                    onClick={() => void deleteImage(g)}
                  >
                    ✕
                  </button>
                  {/* Edit & resend: a received picture back onto the compose stage, to
                      answer a picture with that picture plus your
                      text. Same fetch bridge the BMP fallback proved out; the file then
                      rides the ORDINARY loadImage path, so format sniffing, orientation
                      and the ident all apply exactly as if it were dropped in. */}
                  <button
                    type="button"
                    className="sstv-thumb-edit"
                    aria-label={t('sstv.gallery.edit.aria', {
                      mode: g.mode,
                      when: fmtUtc(g.finishedUtc),
                    })}
                    title={t('sstv.gallery.edit.title')}
                    onClick={() => void editAndResend(g)}
                  >
                    ✎
                  </button>
                  {/* Inset in reply: this picture, small, in a corner of the picture you send
                      back (picture-in-picture). */}
                  <button
                    type="button"
                    className="sstv-thumb-inset"
                    aria-label={
                      g.fskId
                        ? t('sstv.gallery.inset.aria.call', { call: g.fskId })
                        : t('sstv.gallery.inset.aria', { mode: g.mode, when: fmtUtc(g.finishedUtc) })
                    }
                    title={t('sstv.gallery.inset.title')}
                    onClick={() => void insetFrom(g)}
                  >
                    ⧉
                  </button>
                  <figcaption className="sstv-thumb-caption">
                    <span className="sstv-thumb-mode">{g.mode}</span>
                    {g.fskId && <span className="sstv-thumb-call">{g.fskId}</span>}
                    <span className="sstv-thumb-meta">
                      {fmtUtc(g.finishedUtc)} · {g.freqMhz.toFixed(3)} {MHZ}
                    </span>
                  </figcaption>
                </figure>
              ))
            )}
          </div>
        </CockpitPaneFrame>
  ) : null
  const composePane = built('txcompose') ? (
        <CockpitPaneFrame title={t('sstv.panel.txcompose')} paneId="txcompose" fit="content" {...closeProps('txcompose')}>
          {/* Unnamed section: the frame above is the landmark ("Transmit"); the wrapper
              stays for its column layout, with `.pane-body > .panel` stripping the
              card-in-card chrome. */}
          <section className="sstv-compose panel" ref={composerMounted}>
            <div className="sstv-compose-row">
            <div className={`sstv-compose-stage${packed ? ' sstv-compose-stage-packed' : ''}`}>
            <div
              className={`sstv-tx-drop${packed ? ' loaded' : ''}`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const f = e.dataTransfer.files?.[0]
                if (f) void loadImage(f)
              }}
            >
              {/* THE STAGE. This canvas IS what gets transmitted — `renderTx` reads it
                  straight back with getImageData — so the preview is WYSIWYG down to the
                  pixel, ID plate included. It is also the drag surface: the frame never
                  moves, the source moves behind it. The wrapper exists for the overlay
                  selection outline — a DOM box in percentages of the canvas, because
                  drawing a marquee INTO the canvas would transmit the marquee. */}
              <div className="sstv-stage-wrap">
                <canvas
                  ref={txCanvasMounted}
                  className={`sstv-tx-preview${packed ? '' : ' empty'} drag-${axis}`}
                  role="img"
                  tabIndex={packed ? 0 : -1}
                  aria-label={previewAria}
                  onPointerDown={onPreviewPointerDown}
                  onPointerMove={onPreviewPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onDoubleClick={recentre}
                  onKeyDown={onPreviewKeyDown}
                />
                {packed &&
                  txMode &&
                  overlays.map((it) => {
                    if (it.id !== selectedOv) return null
                    const r = overlayRect(it, txMode.width, txMode.height, measureBanner)
                    return (
                      <div
                        key={it.id}
                        className="sstv-ov-outline"
                        style={{
                          left: `${(r.x / txMode.width) * 100}%`,
                          top: `${(r.y / txMode.height) * 100}%`,
                          width: `${(r.w / txMode.width) * 100}%`,
                          height: `${(r.h / txMode.height) * 100}%`,
                        }}
                      />
                    )
                  })}
              </div>
              {!packed && (
                <div className="sstv-tx-drop-hint">{t('sstv.tx.drop.hint')}</div>
              )}
            </div>
            <label className="sstv-tx-file">
              <span>{imageName ? t('sstv.tx.file.change') : t('sstv.tx.file.choose')}</span>
              <input
                type="file"
                accept={TX_ACCEPT}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void loadImage(f)
                  e.target.value = ''
                }}
              />
            </label>
            </div>
            {(packed != null || imageName != null || notice != null || inset != null) && (
            <div className="sstv-compose-opts">
            {/* THE REPLY INSET (picture-in-picture): which received picture rides in the corner,
                the corner, and the way out. Shown before a background is loaded too, so the
                operator who starts from the gallery sees where it went. */}
            {inset && (
              <div className="sstv-inset-row">
                <span className="sstv-inset-label">
                  {inset.call
                    ? t('sstv.tx.inset.label.call', { call: inset.call })
                    : t('sstv.tx.inset.label', { mode: inset.mode, when: inset.when })}
                </span>
                <select
                  className="settings-input"
                  value={insetCorner}
                  aria-label={t('sstv.tx.inset.corner.aria')}
                  onChange={(e) => pickInsetCorner(e.target.value as InsetCorner)}
                >
                  <option value="tl">{t('sstv.tx.inset.corner.tl')}</option>
                  <option value="tr">{t('sstv.tx.inset.corner.tr')}</option>
                  <option value="bl">{t('sstv.tx.inset.corner.bl')}</option>
                  <option value="br">{t('sstv.tx.inset.corner.br')}</option>
                </select>
                <button type="button" onClick={removeInset}>
                  {t('sstv.tx.inset.remove')}
                </button>
                {!packed && <span className="sstv-inset-hint">{t('sstv.tx.inset.needPicture')}</span>}
              </div>
            )}
            {/* TEXT OVERLAYS — text composed onto the picture. One-click presets that work
                with nothing configured (the Reply pulls the other station's call from
                the newest FSK ID heard), plus free text. Items draw UNDER the ID plate
                by construction. Text that CONTAINS the callsign retires the plate — the
                picture identifies the station either way, and a second copy of the same
                call only costs artwork. Text that does not is not an affirmation, and
                #50 stays a deliberate checkbox for the call that lives in the artwork,
                where nothing here can see it. */}
            {packed && (
              <div className="sstv-ov-presets">
                <span className="sstv-ov-presets-label">{t('sstv.tx.overlay.presets.label')}</span>
                {/* `CQ`, `73` and the `MYCALL` stand-in are PAINTED INTO the picture and go
                    on the air, so they stay written here — as does the `TEXT` placeholder
                    below, which the ident/banner glyph tables have to be able to draw. */}
                <button type="button" onClick={() => addOverlay(presetCq(callsign || MYCALL))}>
                  {CQ_PRESET}
                </button>
                <button type="button" onClick={() => addOverlay(preset73(callsign || MYCALL))}>
                  {SEVENTY_THREE_PRESET}
                </button>
                <button
                  type="button"
                  disabled={!lastHeardCall}
                  title={
                    lastHeardCall
                      ? t('sstv.tx.overlay.reply.title', { call: lastHeardCall })
                      : t('sstv.tx.overlay.reply.none.title')
                  }
                  onClick={() => lastHeardCall && addOverlay(presetReply(lastHeardCall, callsign || MYCALL))}
                >
                  {t('sstv.tx.overlay.reply.label')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    addOverlay({
                      id: newOverlayId(),
                      text: DEFAULT_OVERLAY_TEXT,
                      cx: 0.5,
                      cy: 0.5,
                      size: 2,
                      style: 'crisp',
                      color: 'white',
                      treatment: 'plate',
                    })
                  }
                >
                  {t('sstv.tx.overlay.add.label')}
                </button>
                <ExchangeFill exchange={snap?.contestExchange} into="picture" onFill={(x) => addOverlay(presetExchange(x))} />
              </div>
            )}
            {packed &&
              overlays.map((it) => (
                <div key={it.id} className={`sstv-ov-row${it.id === selectedOv ? ' selected' : ''}`}>
                  <input
                    className="settings-input sstv-ov-text"
                    value={it.text}
                    aria-label={t('sstv.tx.overlay.text.aria')}
                    onFocus={() => setSelectedOv(it.id)}
                    onChange={(e) => updateOverlay(it.id, { text: e.target.value })}
                  />
                  {/* Every <select> here: the LABEL is prose, the `value` is the stored
                      token, and they are not the same string. */}
                  <select
                    className="settings-input"
                    value={it.style}
                    aria-label={t('sstv.tx.overlay.style.aria')}
                    onChange={(e) => updateOverlay(it.id, { style: e.target.value as OverlayItem['style'] })}
                    title={t('sstv.tx.overlay.style.title')}
                  >
                    <option value="crisp">{t('sstv.tx.overlay.style.crisp')}</option>
                    <option value="banner">{t('sstv.tx.overlay.style.banner')}</option>
                  </select>
                  <select
                    className="settings-input"
                    value={it.size}
                    aria-label={t('sstv.tx.overlay.size.aria')}
                    onChange={(e) => updateOverlay(it.id, { size: Number(e.target.value) as OverlayItem['size'] })}
                  >
                    {[1, 2, 3, 4].map((s) => (
                      <option key={s} value={s}>
                        {s}×
                      </option>
                    ))}
                  </select>
                  <span
                    className="sstv-ov-swatches"
                    role="radiogroup"
                    aria-label={t('sstv.tx.overlay.color.aria')}
                  >
                    {OVERLAY_COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={it.color === c.id}
                        // The palette id is the STORED VALUE; this is the word read off it.
                        aria-label={overlayColorLabel(c.id)}
                        className={`sstv-ov-swatch${it.color === c.id ? ' active' : ''}`}
                        style={{ background: colorCss(c.id) }}
                        onClick={() => updateOverlay(it.id, { color: c.id })}
                      />
                    ))}
                  </span>
                  <select
                    className="settings-input"
                    value={it.treatment}
                    aria-label={t('sstv.tx.overlay.treatment.aria')}
                    onChange={(e) =>
                      updateOverlay(it.id, { treatment: e.target.value as OverlayItem['treatment'] })
                    }
                    title={t('sstv.tx.overlay.treatment.title')}
                  >
                    <option value="plate">{t('sstv.tx.overlay.treatment.plate')}</option>
                    <option value="outline">{t('sstv.tx.overlay.treatment.outline')}</option>
                  </select>
                  <button
                    type="button"
                    className="sstv-ov-remove"
                    aria-label={t('sstv.tx.overlay.remove.aria', { text: it.text })}
                    title={t('sstv.tx.overlay.remove.title')}
                    onClick={() => {
                      if (selectedOv === it.id) setSelectedOv(null)
                      commitOverlays(overlaysRef.current.filter((o) => o.id !== it.id))
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            {/* What actually goes out: the source size, the raster it was resized to,
                the mode, and — the number that matters most before a Send — how long the
                rig will be keyed. A 290 s PTT hold is an expensive place to discover a
                bad crop. */}
            {imageName && txMode && (
              <span className="sstv-tx-name" title={imageName}>
                {t('sstv.tx.name', {
                  name: imageName,
                  size: srcSize ? ` (${srcSize.w}×${srcSize.h})` : '',
                  w: txMode.width,
                  h: txMode.height,
                  mode: txMode.name,
                  // The callsign burst is part of the over, so it is part of the
                  // number that says how long the rig will be keyed. Quoting the
                  // picture alone would be a second short of the truth, and this
                  // figure is what an operator checks against their TX watchdog.
                  clock: fmtClock(txMode.seconds + idSecs),
                })}
              </span>
            )}
            {/* ⭐ THE IDENT, SAID OUT LOUD — where it is: the plate, the operator's own
                text, or whose word says it is already in the artwork (#50) — or that Send
                is going to refuse and why. */}
            {packed && (
              <span className={`sstv-tx-id${callsign ? '' : ' missing'}`}>
                {callsign ? (
                  idInImage && inset ? (
                    // The word stands aside while an inset could cover the call it vouches for.
                    t('sstv.tx.id.plateInset', { call: callsign })
                  ) : idInImage ? (
                    t('sstv.tx.id.inPicture', { call: callsign })
                  ) : overlayCarriesId() ? (
                    t('sstv.tx.id.inText', { call: callsign })
                  ) : (
                    t('sstv.tx.id.plate', { call: callsign })
                  )
                ) : (
                  // Send refuses without a callsign, so this line is a stop sign — it carries
                  // the way to clear it rather than the name of a screen to go looking for.
                  <>
                    {t('sstv.tx.id.missing')}{' '}
                    {onOpenSettings ? (
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => onOpenSettings('operator-radio')}
                      >
                        {t('sstv.tx.id.missing.action')}
                      </button>
                    ) : (
                      t('sstv.tx.id.missing.where')
                    )}
                  </>
                )}
              </span>
            )}
            {/* #50 (akhepcat): a pre-made QSO card already shows the call, and the plate
                would cover artwork to repeat it. Per-image on purpose — it RESETS when a
                new image loads, because an affirmation is about one picture, and a sticky
                toggle would quietly carry it onto the next image, which may not identify
                anyone. It is REMEMBERED for that one picture (by its content, not its
                name), so a card ticked once comes back ticked; unticking forgets it. The
                identification is the operator's responsibility either way; this checkbox
                is them telling us where it lives. */}
            {packed && callsign && (
              <label className="sstv-tx-idopt" title={t('sstv.tx.idopt.title')}>
                <input
                  type="checkbox"
                  checked={idInImage}
                  onChange={(e) => {
                    setIdInImage(e.target.checked)
                    rememberIdInImage(callsign, pictureKeyRef.current, e.target.checked)
                    // The preview must show what will actually transmit, immediately.
                    idInImageRef.current = e.target.checked
                    renderTx(modeSlugRef.current, true)
                  }}
                />
                {t('sstv.tx.idopt.label')}
              </label>
            )}
            {/* Warnings that must survive to Send time, so a badge in the composer
                rather than a toast that has already gone. */}
            {srcSize && txMode && isUpscale(srcSize.w, srcSize.h, txMode.width, txMode.height) && (
              <span className="sstv-tx-notice warn">
                {t('sstv.tx.notice.upscale', {
                  w: srcSize.w,
                  h: srcSize.h,
                  mode: txMode.name,
                  mw: txMode.width,
                  mh: txMode.height,
                })}
              </span>
            )}
            {srcSize && txMode && isExactFit(srcSize.w, srcSize.h, txMode.width, txMode.height) && (
              <span className="sstv-tx-notice">
                {t('sstv.tx.notice.exactFit', { w: txMode.width, h: txMode.height })}
              </span>
            )}
            {notice && (
              <span className={`sstv-tx-notice ${notice.kind}`} role="status">
                {notice.text}
              </span>
            )}
            </div>
            )}
            </div>
          </section>
        </CockpitPaneFrame>
  ) : null
  // Gray and still in the Tab order, so its reason can be read (the ATU button's way). A picture on its way is Stop's.
  const sendNeedsPane = !sending && !composerThere
  const txBar = (
      <div className="sstv-tx-bar" aria-label="SSTV transmit controls">
        <label className="sstv-tx-mode">
          <span>{t('sstv.tx.mode.label')}</span>
          <select
            value={modeSlug}
            onChange={(e) => changeMode(e.target.value)}
            aria-label={t('sstv.tx.mode.aria')}
            title={t('sstv.tx.mode.title')}
          >
            {TX_MODE_GROUPS.map((g) => (
              <optgroup key={g} label={g}>
                {SSTV_TX_MODES.filter((m) => m.group === g).map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.name} · ≈{m.seconds}s · {m.width}×{m.height}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="sstv-tx-actions">
          <button
            type="button"
            className="sstv-tx-send"
            onClick={() => void sendImage()}
            disabled={!sendNeedsPane && (!packed || sending || !callsign)}
            aria-disabled={sendNeedsPane || undefined}
            title={
              sendNeedsPane ? t('sstv.tx.send.paneAway') :
              !packed
                ? t('sstv.tx.send.noImage.title')
                : !callsign
                  ? t('sstv.tx.send.noCallsign.title')
                  : t('sstv.tx.send.title', { call: callsign })
            }
          >
            {t('sstv.tx.send.label')}
          </button>
          {/* ⚠️ NOT MIGRATED — Stop is SSTV's stop-line census, and components/stop-line.test.tsx
              finds it by ACCESSIBLE NAME (/^stop$/i). Label and tooltip move in the
              transmit-path batch, with that sweep re-run. */}
          <button
            type="button"
            className="sstv-tx-stop"
            data-stop-control="sstv-stop"
            onClick={stopTx}
            disabled={!sending}
            title="Stop the transmission in progress and unkey"
          >
            Stop
          </button>
        </div>
        {sending && (
          <div
            className="sstv-tx-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={txProgressPct}
            aria-label={txStatus}
          >
            <div className="sstv-tx-progress-status" role="status">
              {txStatus}
            </div>
            <div className="sstv-tx-progress-track">
              <div className="sstv-tx-progress-fill" style={{ width: `${txProgressPct}%` }} />
            </div>
          </div>
        )}
        {/* A picture the engine DROPPED while it waited for the transmitter (TX went off, the
            dial left the licence privileges, or the Phone screen was left), or one the radio
            loop CUT SHORT on the air (transmit went off under it, or a tune, a radio switch or
            another stop ended its transmission), says so here, beside Send, until the next
            picture keys: the engine's own sentence, like the RTTY, PSK and CW keyer warnings. */}
        {!sending && txNotice && (
          <div className="cw-keyer-warn" role="alert">
            ⚠ {txNotice}
          </div>
        )}
      </div>
  )
  const sstvPower = (): CockpitHeaderPower => ({
            value: txPower,
            unit: '%',
            onChange: (pct: number) => {
              // The drag IS the operator's latest word on drive, and it has already reached
              // the rig — Send must not overwrite it with the Settings default.
              powerTouched.current = true
              setTxPower(pct)
              void setRfPower(pct / 100).catch(showWhenDriving)
            },
            label: t('sstv.header.power.label'),
            title: t('sstv.header.power.title'),
          })

  // ── SSTV IN ITS BOARD FRAME (`framed`: the main window's SSTV screen) ───────────────────────────────────────────
  // Two things where the view had one stage: the band waterfall in the head (always, so the band stays in sight while a
  // picture arrives), and the picture in the Receive widget, whose head holds the receive controls (Armed, Start in a
  // mode, Start, Slant). What moved, and only moved: RF power with the meters and the way to the large meters pane to
  // the strip's METERS cell; the rotor to ROTOR. The transmit bar (mode, Send, Stop, progress) is the frame's dock, the
  // same element on the same handlers; TX On, Tune, ATU and Stop TX are the strip's cluster as before.
  if (framed) {
    const panes: DigitalFramePanes = {
      radioLine: snap ? (
        <DigitalLine
          screen="sstv"
          band={
            onSetFrequency ? (
              <FrequencyControl channels={plan} dialMhz={snap.radio.dialMhz} band={snap.radio.band} mode={snap.radio.sideband} variant="compact" showReadout={false} showModeToggle={snap.radio.dialMhz >= FM_FLOOR_MHZ} onSet={onSetFrequency} />
            ) : (
              <span className="cockpit-ph-pill" title={t('sstv.header.band.title')}>
                {bandLabelForMhz(snap.radio.dialMhz) || '— band —'}
              </span>
            )
          }
          mode={
            <span className="cw-mode-badge" title={t('sstv.header.mode.title')}>
              {modeBadge}
            </span>
          }
          dial={<CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={onSetFrequency ? commitDial : undefined} digitTune={onSetFrequency != null} wheelSensitivity={wheelSensitivity} />}
        />
      ) : null,
      // The waterfall alone: the receiver's words stand in the Receive pane, so the head's row is all picture.
      waterfall: built('scope') ? <div className="sstv-band">{bandWaterfall}</div> : null,
      sstvReceive: (
        <CockpitPaneFrame title={t('sstv.stage.aria')} paneId="sstvReceive">
          {/* The receive controls as the pane's first row, which wraps (in a pane head they ran past its edge at
              514x342 in Russian, measured); the picture under them. */}
          <div className="sstv-rx-controls">{rxControls}</div>
          <section className="sstv-canvas sstv-receive" aria-label={t('sstv.stage.aria')} ref={stageRefCb}>
            {inFlight ? (
              liveEl
            ) : (
              <div className={`sstv-band-caption rx-${rx.state}`}>
                {rx.text}
                {dataModeSignpost}
              </div>
            )}
          </section>
        </CockpitPaneFrame>
      ),
      sstvGallery: galleryPane,
      sstvComposer: composePane,
      rfScope: built('rfScope') ? (
        <RfScopePane closeProps={closeProps('rfScope')} dialMhz={snap?.radio.dialMhz ?? 0} keyed={sending || (snap?.radio.tuning ?? false)} theme={theme} active={active} privilegeMode={snap?.radio.operatingMode} />
      ) : null,
      // In the board the pane fills its widget box; its share of the column is the board item's weight (SSTV_BOARD).
      txMetersPane: host != null && snap ? <TxMetersPane radio={snap.radio} weight={1} close={closeProps('txMetersPane')} digital /> : null,
      spotsBoard: null,
      neededBoard: null,
    }
    const strip = snap ? (
      <DigitalStrip
        screen="sstv"
        active={active}
        radio={snap.radio}
        onSetTxEnabled={onSetTxEnabled}
        onTune={(on) => {
          void setTune(on).then((st) => onSnap?.(st)).catch((e) => pushToast(String(e), 'error'))
        }}
        onAtuTune={() =>
          void atuTune()
            .then((st) => onSnap?.(st))
            .catch((e) => pushToast(String(e), 'error'))
        }
        onAtuBypass={() =>
          void atuBypass()
            .then((st) => onSnap?.(st))
            .catch((e) => pushToast(String(e), 'error'))
        }
        onStopTx={() => {
          void haltTx()
        }}
        alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
        power={<CockpitPower power={sstvPower()} />}
        meters={<TxMeters radio={snap.radio} strip digital />}
        metersPane={panels?.setPanelState ? { shown: hasMetersPane, onToggle: () => digitalBoard.api(panels).setPanelState('txMetersPane', hasMetersPane ? 'removed' : 'docked') } : undefined}
        rotor={rotorEl}
      />
    ) : (
      <div className="cockpit-txstrip" />
    )
    return (
      <DigitalFrameProvider panes={panes}>
        <BoardFrame
          frame="sstv"
          board={board}
          factory={ownBoard == null}
          catalog={WIDGET_CATALOG}
          renderWidget={(ctx) => renderDigitalWidget(ctx, 'sstv')}
          tabLabel={digitalTabLabel}
          headDivider
          strip={strip}
          dock={txBar}
        />
        <DigitalBoardTools
          active={active}
          control={digitalBoard.control(board)}
          panels={
            host && panels ? (
              <PanelsMenu
                items={host.menuItems}
                onToggle={(id, show) => digitalBoard.api(panels).setPanelState(id as SstvPanelId, show ? 'docked' : 'removed')}
                onUndo={panels.undo}
                canUndo={panels.canUndo}
                onReset={() => digitalBoard.reset(panels.reset)}
                stopRoot='main.board-frame[data-frame="sstv"]'
              />
            ) : undefined
          }
        />
      </DigitalFrameProvider>
    )
  }

  return (
    <main className="layout single sstv-view">
      {snap && (
        <CockpitHeader
          pinned
          snap={snap}
          onSnap={onSnap}
          // RF POWER (the radio's output over CAT, `setRfPower`; labelled "RF power", never the
          // audio drive's "Drive"). SSTV shipped with only the TX-enable latch, so an operator had
          // no power control, no Tune to set it against, and no Stop TX in the place every other
          // cockpit puts one (operator, 2026-08-04). It matters more here than anywhere: SSTV
          // carries the picture in the AUDIO, so overdriving past ALC does not just splatter, it
          // visibly wrecks the image at the far end. The latch, Tune, the ATU and Stop TX are in
          // the TX strip under the stage.
          power={sstvPower()}
          modeIndicator={
            <span className="cw-mode-badge" title={t('sstv.header.mode.title')}>
              {modeBadge}
            </span>
          }
          bandControl={
            onSetFrequency ? (
              <FrequencyControl
                channels={plan}
                dialMhz={snap.radio.dialMhz}
                band={snap.radio.band}
                mode={snap.radio.sideband}
                variant="compact"
                showReadout={false}
                // ⭐ THE MISSING HALF OF THE TESTER'S WORKFLOW: with this off there was no way
                // to declare a CUSTOM dial FM in this cockpit at all — only the plan's two FM
                // rows could ever arm the hold, so "my own custom-mode frequency (local FM
                // repeater)" could not be operated. The pick routes through `sstv_tune`, which
                // arms the FM-channel hold for mode == "fm".
                //
                // ⚠️ ≥29 MHz ONLY, and the floor is not ours to move: `Settings::rig_mode` and
                // `rig_mode_effective` both refuse FM below 29 MHz on purpose
                // (`fm_does_not_follow_the_operator_down_to_hf` — working an FM repeater and
                // then tuning to 20 m phone must not command FM onto 20 m). Showing the button
                // on HF would let it LATCH (the toggle reads `radio.sideband`, which the pick
                // writes) while nothing commanded FM — a control that looks like it worked and
                // did nothing. HF SSTV is SSB everywhere, so there is nothing to offer there.
                showModeToggle={snap.radio.dialMhz >= FM_FLOOR_MHZ}
                onSet={onSetFrequency}
              />
            ) : (
              <span className="cockpit-ph-pill" title={t('sstv.header.band.title')}>
                {bandLabelForMhz(snap.radio.dialMhz) || '— band —'}
              </span>
            )
          }
          onCommitDial={onSetFrequency ? commitDial : undefined}
          digitTune={onSetFrequency != null}
          wheelSensitivity={wheelSensitivity}
          actions={
            host && panels ? (
              <PanelsMenu
                items={host.menuItems}
                onToggle={(id, show) => panels.setPanelState(id as SstvPanelId, show ? 'docked' : 'removed')}
                onUndo={panels.undo}
                canUndo={panels.canUndo}
                onReset={panels.reset}
              />
            ) : undefined
          }
        >
          {rxControls}
          {/* THE ROTOR STRIP, after the receive controls so none of them moves. SSTV has no Call
              box: the station it answers is the one the Reply preset uses, the newest FSK ID heard.
              `active`, because this cockpit stays mounted while hidden (its VIS receiver never
              sleeps). Its ■ stops the rotator, never a transmission. */}
          {rotorEl}
        </CockpitHeader>
      )}

      {/* THE RX STAGE — and the ⊞ tick reaches only HALF of it, which is what the gate says.
          This one region is the band waterfall until a VIS lands and the decoding PICTURE after
          it (they swap in place rather than reflowing the view). `scope` hides the band half; a
          picture in flight takes the stage whatever the box says, because the decode is the
          thing this view is FOR, not a panel — an operator who unticked the waterfall last week
          has not asked to stop seeing pictures.

          THE GATE IS ON THE WHOLE SECTION, not on the <Waterfall> inside it, and that is the
          layout half. `.sstv-canvas` is `flex: 1.1 1 0` with a 16em floor — keep the section and
          hide only its contents and the operator trades a waterfall for a 16em bordered void
          that hoards the height he was trying to reclaim. Dropped entirely, the height goes to
          the pane region (the shell's grower, its gallery the fill pane) and the composer stays content-height.

          Nothing here stops a transmission: the stage is display only, with no click-to-tune at
          all in this cockpit. Stop lives in `.sstv-tx-bar` and the TX-enable latch in the
          header, neither with a ⊞ id (THE STOP LINE). */}
      {(inFlight || shown('scope')) && (
      <>
      <section className="sstv-canvas" aria-label={t('sstv.stage.aria')} ref={stageRefCb}>
        {inFlight ? (
          liveEl
        ) : (
          // ⭐ THE BAND, WHEN NOTHING IS DECODING. The operator had no way to see
          // what was on the frequency: "I've got no waterfall. It'd be nice to have
          // a waterfall ... to understand what's on the band right now."
          //
          // The SAME REGION becomes the picture once a VIS lands (the branch
          // above), which is the operator's other ask — "as the band is coming in
          // with the signal, actually show the image in the band as it decodes" —
          // and they chose the picture REPLACING the band over an overlay or a
          // split. One place: it is the band until there is an image, then it is
          // the image.
          bandEl
        )}
      </section>
      {/* THE STAGE'S DIVIDER (layout L6), under it and with it, a shell child like the scope
          dividers. It sizes the stage — the band or the picture, whichever is on it — and it
          paints NOTHING until the operator moves it: the stage is a grower that follows this
          view at every window, and no fixed share reproduces it (`.sstv-canvas[data-sized]`,
          styles.css). Moved, the size is stored per surface; Backspace or a double-click gives
          the growing stage back. It stops nothing and sends nothing (THE STOP LINE). */}
      <PaneSeam
        axis="y"
        varName="--sstv-stage-h"
        strip={stageRef}
        storageKey="nexus.split.sstv.stage"
        min={SSTV_STAGE_SPLIT_MIN}
        max={SSTV_STAGE_SPLIT_MAX}
        defaultPct={null}
        label={t('sstv.stage.splitter.label')}
      />
      </>
      )}

      {/* THE TX STRIP — FT's cluster under the RX stage (2026-10-01): the TX-enable
          latch (a STOP here: set_tx_enabled(false) arms sstv_abort), Tune, the rig's ATU and
          Stop TX, sticky so they never leave the window. A shell child with no ⊞ id. The view's
          own pinned Stop in `.sstv-tx-bar` stays — it is the TX-locked one the stop-line census
          pins (stop-line.test.tsx) — and this is the familiar Stop TX every screen has. */}
      {snap && (
        <CockpitTxStrip
          alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
          radio={snap.radio}
          onSetTxEnabled={onSetTxEnabled}
          onTune={(on) => { void setTune(on).then((st) => onSnap?.(st)).catch((e) => pushToast(String(e), 'error')) }}
          onAtuTune={() =>
            void atuTune()
              .then((st) => onSnap?.(st))
              .catch((e) => pushToast(String(e), 'error'))
          }
          onAtuBypass={() =>
            void atuBypass()
              .then((st) => onSnap?.(st))
              .catch((e) => pushToast(String(e), 'error'))
          }
          onStopTx={() => { void haltTx() }}
          meters={chrome.wide ? <TxMeters radio={snap.radio} strip digital /> : undefined}
          // The way to the large meters, after the strip's meters (CW's and Phone's button): it opens a
          // readout and moves no control in the strip.
          metersPane={panels?.setPanelState ? { shown: hasMetersPane, onToggle: () => digitalBoard.api(panels).setPanelState('txMetersPane', hasMetersPane ? 'removed' : 'docked') } : undefined}
        />
      )}

      {/* THE PANE REGION — the shell contract's one `.cockpit-panes` region (RTTY's and PSK's): a
          single column holding the RF scope pane, the large TX meters pane, the gallery and, LAST, the
          composer, directly over the Send/Stop bar (#479: the gallery in the middle, the composer at
          the bottom). One column group, so it fills at every width (useRegionCols `oneGroup`); the
          composer is a content-height strip and the gallery the fill pane, and where they do not fit
          the COLUMN scrolls, not the shell. The header (pinned), the RX stage, the TX strip and the TX
          bar stay shell children, so no pane can move them. The order is this code's: SSTV stores no
          placement, so a saved layout opens in it with every pane shown or hidden as it was. */}
      <div className="cockpit-panes" ref={panesRef}>
      <div className="cockpit-col">
      {/* THE RF SCOPE PANE — the radio's own panadapter, hidden until ticked (RF_SCOPE_PANEL_ID):
          RTTY's placement, a fill frame first in the region under the TX strip. Display only — it hosts no
          stop control and no sender — and separate from the RX stage, which stays the band or the
          picture whatever this box says. */}
      {shown('rfScope') && (
        <RfScopePane
          closeProps={closeProps('rfScope')}
          dialMhz={snap?.radio.dialMhz ?? 0}
          keyed={sending || (snap?.radio.tuning ?? false)}
          theme={theme}
          active={active}
          privilegeMode={snap?.radio.operatingMode}
        />
      )}

      {/* THE LARGE TX METERS PANE (#479): FT's, Phone's and CW's readout, hidden until ticked, here or
          from the strip's button. A fill pane under the RF scope pane and over the gallery, sharing the
          spare height with it. Display only: it keys nothing, stops nothing, and its hide ends nothing. */}
      {hasMetersPane && snap && <TxMetersPane radio={snap.radio} weight={TX_METERS_PANE_WEIGHT.sstv} close={closeProps('txMetersPane')} digital />}

      {galleryPane}

      {/* THE COMPOSER, LAST — CockpitPaneFrame with ROLES, in the region's one column, at its foot over
          the Send/Stop bar (#479). The old `.sstv-lower` wrapper split the region 50/50 whatever the
          panes held (census #10: ~440px dead per pane on an ultrawide with an empty gallery); the
          composer is a content-height strip and the gallery the fill pane.
          ITS BODY IS ONE ROW (cockpit-panes.css `.sstv-compose-row`): the picture side (the drop zone and
          the file picker), then the options (the overlays, what goes out, the ident, the warnings). The
          row wraps by the composer's own width, so the options fall under the picture where both do not
          fit, at any zoom. Empty, the picture side takes the whole row as the drop zone always did;
          loaded, it is the preview's width. The options are drawn only once there is something in them. */}
      {composePane}
      </div>
      </div>

      {/* Pinned TX dock — transmit mode + Send + Stop + progress. TX-LOCKED: never a
          removable panel, so Stop is ALWAYS reachable (paramount SSTV TX-safety). LAST
          shell child on purpose (the .cockpit-txdock discipline): the bar is sticky at
          the scrollport bottom, so when the shell's deficit valve scrolls, Send/Stop
          stay parked — mid-column it scrolled off the TOP on the way to the gallery. */}
      {/* ⚠️ THE BAR'S OWN ACCESSIBLE NAME IS NOT MIGRATED — it names the stop control it
          holds, and it moves with the stop line in the transmit-path batch. */}
      {txBar}
    </main>
  )
}
