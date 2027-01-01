// THE SHELL'S TWO BARS — the global bar (44 px) and its second row (34 px), the chrome every screen
// lives under. They replace the top bar and the left rail; what each held is here, or in the row.
//
//   global bar   brand · call/grid · the eight areas · status lane · TX lamp · dial+mode · CAT ·
//                the NOW chips · the Dashboard switch (beside a cockpit) · mode badge · UTC
//   second row   the area's sections · screen tools (Help, Field, the RX level, the mode tier and the
//                Tx cycle and the slot timing where the top bar had them) · on the screens with
//                no cockpit, the four transmit buttons at the right end
//
// What this module guarantees:
//   · WHICH SCREEN GETS WHAT IS ONE TABLE (screenChrome.ts `chromeFor`), not a prop per screen threaded
//     from App, and screenChrome.test.ts holds it: the transmit buttons are in the row on exactly the screens that
//     have no cockpit strip of their own and are not Conditions or Satellites, as before the shell.
//   · THE FOUR TRANSMIT BUTTONS ARE THE TOP BAR'S FOUR, MOVED: the same elements, names, tooltips,
//     order and handlers (`ShellTx`, props from App, never the slice), the same `data-stop-control`.
//   · THE BAR NEVER SCROLLS AND NEVER CLIPS. When its line is full, things leave in a fixed order
//     (useBarFit): the version, then the NOW chips fold behind a "Now" button (the feeds first, then
//     the three verdicts), then the dial readout shortens, then the spacing tightens, then the brand
//     word goes. The callsign, the areas, the TX lamp, CAT, UTC and the Dashboard switch never
//     leave (the switch becomes its icon alone where the chips fold). Below that the bar wraps onto
//     another line; it is never cut.
//   · NOTHING STATE-DEPENDENT CHANGES THE BAR'S OR THE ROW'S HEIGHT: the status lane and the operator
//     chip take only free room (cockpit-panes.css), and the row's groups keep their widths.
//
// ⚠️ THIS FILE IS **PARTIAL** ON THE i18n LIST (i18n/hardcoded-strings.test.ts), and what is
// deferred is the TX CLUSTER: TX On/Off (its two tooltip arms state the abort semantics — "an
// FT over already in flight finishes" — and its labels name the latch), TUNE and STOP TX, which
// key and cut a carrier. (The TX WATCHDOG chip was deferred with them; since 2026-11-07 the
// watchdog's halt is a status-lane item App raises in catalog words.) Transmit-path controls and their accessible names move in their own
// batch, with the stop-line sweeps re-run. Everything else here is migrated under `topbar.*`.
//
// The units rule lands on the BAR: every tier and mode name, the DT and clock readouts, the
// slot countdown, the callsign and grid, and the four plates below are tokens and measurements
// and stay in the code.
import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Settings as SettingsGlyph } from 'lucide-react'
import { ListenLevel } from '../components/ListenLevel'
import type { RadioStatus, Tier } from '../types'
import { isOnAir, isRxOnly } from '../types'
import { Menu } from '../components/ui/Menu'
import { FrequencyControl } from '../components/FrequencyControl'
import { StatusLane } from '../components/StatusLane'
import { CalendarReminder } from '../components/CalendarReminder'
import { LiveLevelMeter } from '../components/LiveMeters'
import { RadioSwitcher } from '../components/RadioSwitcher'
import { StopTxButton } from '../components/StopTxButton'
import { stationProfileName } from '../components/StationProfiles'
import { DashboardSwitch, NowBar } from '../components/NowBar'
import { appVersion, repairClock } from '../api'
import { pushToast } from '../toast'
import { openDonatePage } from '../features/supportNexus'
import { t } from '../i18n'
import { useLocale } from '../i18n/useLocale'
import { T } from '../i18n/T'
import { UtcClock } from '../components/UtcClock'
import { drivesAnotherStation } from '../features/durableStore'
import { useCompactChrome } from '../features/compactChrome'
import { catDetailText } from '../features/catDetail'
import { localizeRefusal } from '../radioRefusal'
import { useShellChrome, type ShellChrome } from '../features/selfFed/shell'
import { AreaNav, ModeBadge, SectionNav, useSatellitesArea } from './ShellNav'
import { areaById, areaLabel, areaOf } from './areas'
import { chromeFor } from './screenChrome'
import { gearLabel, settingsHomeFor } from '../settings/gear'
import { FIT, FIT_MAX, ROW_FIT, ROW_FIT_PLAIN, useBarFit } from './useBarFit'
import { useOwnLogbook } from '../features/ownLogbook'
import { LayoutSwitch } from './LayoutSwitch'
import { useViewportClass, viewportAtLeast } from '../useViewport'
import { TIER_PILLS, pillSmall, tierTitle } from '../features/tierPills'
import { ShellSlotHost } from './shellSlots'
import { isOperatingFrame } from '../features/boards/frames'
import { BoardEditBar } from '../components/BoardEditBar'
import { useBoardOffer } from '../components/BoardOffer'
import { mountBoardEditBar, useBoardEditSession } from '../components/boardEditSession'
import { txOtherDialWords } from '../features/txOtherDial'

/** The bar's own plates: the product name, the two directions of the TX/RX indicator, the
 *  operator prefix, the recording badge and the CAT sign. Tokens, named so the catalog guard reads them as the
 *  deliberate constants they are. (The clock's UTC label is the clock's own, `UtcClock`.) */
const NEXUS = 'Nexus'
const TX = 'TX'
const RX = 'RX'
const OP = 'OP'
const LOG = 'LOG'
/** The most of a profile's name the LOG tag draws; its tooltip has all of it. */
const LOG_NAME_MAX = 16
const REC = 'REC'
const CAT_OK = 'CAT ✓'
const CAT_BAD = 'CAT ✗'
const CAT_NA = 'CAT —'

// The robust tier is TempoDeep — a non-coherent, fading-resilient 15 s mode that
// holds up where TempoFast (and FT8) collapse under multipath/Doppler. FT8 itself is
// a separate Phase-2 addition (its decode pipeline isn't wired yet).

function dtLabel(dtSec: number): string {
  const v = Math.round(dtSec * 10) / 10
  return `DT ${v > 0 ? '+' : ''}${v.toFixed(1)}s`
}

/** Collapse a CAT mode string to its sideband FAMILY, so the top bar only flags a real
 * disagreement. The data variants ride the same sideband (PKTUSB is USB with the rear jack
 * live — an Icom shows it as USB-D), and FMN/WFM are still FM, so none of those are a
 * mismatch worth shouting about outside an operating cockpit. */
function modeFamily(mode: string): string {
  const m = mode.trim().toUpperCase()
  // PKTFM / FM-D belongs to the FM family for exactly the reason PKTUSB belongs to USB: same
  // emission, rear jack live. Nexus commands it while an SSTV image is on the air on an FM
  // channel, and a Hamlib backend reports an FTDX10 in DATA-FM as PKTFM — so without this the
  // top bar would flag a mismatch against the FM it believes, for the whole picture.
  if (/^(PKT|DATA[- ]?)?W?FM/.test(m) || m === 'FM-D') return 'FM'
  if (/^(PKT|DATA[- ]?)?USB/.test(m) || m === 'USB-D') return 'USB'
  if (/^(PKT|DATA[- ]?)?LSB/.test(m) || m === 'LSB-D') return 'LSB'
  // ⭐ CW AND CWR ARE **NOT** COLLAPSED — this arm used to read `if (m === 'CWR') return 'CW'`,
  // and removing it (operator 2026-09-11) is half the fix for the IC-7300 report.
  //
  // The collapse was the reason the old band-aware CW ruling was INVISIBLE in Nexus. Nexus was
  // commanding CWR below 10 MHz; the rig obediently showed CW-R; and this line told the top bar
  // that CW-R and CW were the same thing, so the mismatch pill never appeared. The reporter had
  // to read it off the radio's own front panel, and the maintainer never saw that the same rule
  // was putting HIS rig in CW-U above 10 MHz. A display that hides the distinction a setting
  // controls is not acceptable next to a setting that controls it (`Settings::cw_reverse`).
  //
  // It is NOT the same case as the families above. PKTUSB-vs-USB and FMN-vs-FM are one emission
  // wearing two vendor names, so flagging them would be noise. CW-vs-CWR is a real difference in
  // what the rig is doing — the operator hears a different pitch on the same signal — and is
  // exactly what the new setting selects, so it is a disagreement worth showing.
  //
  // ⚠️ KNOWN, ACCEPTED NOISE: an operator who turns `cw_reverse` ON and runs a rig with no CWR
  // at all (2036 SmartSDR CAT, 23005 SmartSDR native, 2048 PowerSDR, 2054 Thetis) now gets a
  // standing pill. That is the mode ladder's CWR→CW fallback landing honestly, and the pill is
  // telling the truth: the rig is not in reverse and cannot be. Silence there would be the
  // defect this line was removed for.
  //
  // The SPELLINGS of each, though, are one mode (#593), mapped as the rig link maps them
  // (omnirig `OmniMode`: CW-U is the normal CW, CW-L the reverse; CI-V reads CW-R as CWR): a rig
  // reporting its normal CW as CW-U agrees with CW, and CW-R / CW-L / CWL are all CWR.
  if (m === 'CW-U' || m === 'CWU') return 'CW'
  if (m === 'CW-R' || m === 'CW-L' || m === 'CWL') return 'CWR'
  if (m === 'RTTYR') return 'RTTY'
  return m
}

/** The rig's real mode when it disagrees with what Nexus believes, else null.
 * `rigMode` is Hamlib's `m`, which some backends answer from cache — good enough for a
 * display hint, never good enough to verify a set (see reference-section-follow).
 *
 * Exported because the Operate cockpit needs the SAME verdict and could not have it: App hides
 * the whole frequency-readout group there (`hideFrequencyControl`), and this pill lives inside
 * it, so a rig moved at the radio — the everyday SmartSDR case — was invisible in the one cockpit
 * that transmits unattended (2026-08-17 Flex audit, wave-1 #54). One rule, one place. */
export function modeMismatch(
  rigMode: string | null | undefined,
  believed: string,
  rigConfirmed: boolean | undefined,
): string | null {
  const rig = (rigMode ?? '').trim()
  if (!rigConfirmed || rig === '') return null
  return modeFamily(rig) === modeFamily(believed) ? null : rig.toUpperCase()
}

/** The mode the CW screen's section commands the rig to, for the bar's readout and its mismatch
 * pill (#593): it mirrors the CW arm of the engine's section policy (tempo-app settings.rs
 * `rig_mode_on_sideband`) and commands nothing. The keyers the rig keys itself (CAT, WinKeyer, the
 * serial keyline) put it in its own CW, or CW-R with reverse CW on; the soundcard keyer keys a tone
 * through a DATA mode on the LSB side below 10 MHz and the USB side above (`modeFamily` reads
 * PKTLSB/PKTUSB as that side). `keyer` is the engine's own (`radio.cwKeyer`), 'cat' when absent as
 * the engine's default is. */
export function cwSectionMode(keyer: string | null | undefined, reverse: boolean | undefined, dialMhz: number): string {
  if ((keyer ?? 'cat') === 'soundcard') return dialMhz < 10 ? 'LSB' : 'USB'
  return reverse ? 'CW-R' : 'CW'
}

/** Format the clock offset as a signed seconds value, e.g. "+0.32s". */
function clockLabel(ms: number): string {
  const s = ms / 1000
  return `${s > 0 ? '+' : ''}${s.toFixed(2)}s`
}

/** Measurement age as an invariant `N min`, floored at 1 so a just-taken
 *  measurement never reads "0 min ago". `min` is the SI symbol and stays in the
 *  code with the other units. */
function clockAgeLabel(secs: number): string {
  return `${Math.max(1, Math.round(secs / 60))} min`
}

/** Above this much CORRECTED offset the chip goes amber — not because the
 *  station's timing is wrong (it is not; Nexus is steering by exactly this
 *  number) but because `tempo_core::logbook` stamps QSOs from the RAW system
 *  clock, so a second of PC-clock error is a second of error in every logged
 *  and uploaded record. */
const CLOCK_LOG_CONCERN_MS = 1000

/** The clock chip — what Nexus knows about the PC clock, said honestly.
 *
 * ⚠️ THIS CHIP USED TO LIE, AND THE LIE WAS SPECIFIC. It painted the raw offset
 * red above 1 s and its tooltip told the operator to "sync via NTP / time.is"
 * — advice for a problem Nexus has corrected in the radio loop since June 2026
 * (`service.rs` subtracts the measured offset from the system clock so TX keys
 * and decode windows land on the true UTC grid). A working station with a
 * sloppy clock therefore showed a red alarm about nothing, which is how an
 * operator learns to ignore a chip.
 *
 * Four states, each saying something different and only one of them asking the
 * operator to do anything:
 *
 *  - **too far out** (guard 3, |offset| > 60 s) — the one case where "fix the
 *    machine's clock" is the right advice, because Nexus refuses to steer by it;
 *  - **corrected** — the ordinary case: the offset is what we are ALREADY
 *    applying, with its age and how many servers agreed;
 *  - **expired** — off-grid long enough that the last measurement aged out of
 *    its hold window, so steering has stopped and slot timing follows the PC
 *    clock again. This one used to happen SILENTLY;
 *  - **never measured** — the pre-existing DT-derived health, unchanged. */
function ClockChip({ radio }: { radio: RadioStatus }) {
  // Who is keeping this clock right, appended to whatever the chip says. On the
  // machines where it matters most it is the whole answer: a station running
  // NetTime or Meinberg has a clock Nexus deliberately does not touch (guard 8),
  // and without this the operator sees a chip full of numbers and no way to know
  // that nothing here is theirs to fix.
  const owner = radio.clockOwnerNote?.trim() ? ` (${radio.clockOwnerNote.trim()})` : ''

  if (radio.clockGrossMs != null) {
    const offset = clockLabel(radio.clockGrossMs)
    return (
      <span className="timesync bad" title={t('topbar.clock.gross.title', { offset }) + owner}>
        <span className="dot" />
        {t('topbar.clock.gross.label', { offset })}
      </span>
    )
  }

  if (radio.clockOffsetMs != null) {
    const offset = clockLabel(radio.clockOffsetMs)
    const concerning = Math.abs(radio.clockOffsetMs) > CLOCK_LOG_CONCERN_MS
    const title =
      t('topbar.clock.corrected.title', {
        offset,
        age: clockAgeLabel(radio.clockAgeSecs ?? 0),
        servers: String(radio.clockServers ?? 0),
      }) +
      (concerning ? ` ${t('topbar.clock.logNote')}` : '') +
      owner
    return (
      <span className={`timesync ${concerning ? 'warn' : 'ok'}`} title={title}>
        <span className="dot" />
        {t('topbar.clock.corrected.label', { offset })}
      </span>
    )
  }

  if (radio.clockAgeSecs != null) {
    const age = clockAgeLabel(radio.clockAgeSecs)
    return (
      <span className="timesync warn" title={t('topbar.clock.stale.title', { age }) + owner}>
        <span className="dot" />
        {t('topbar.clock.stale.label')}
      </span>
    )
  }

  return (
    <span
      className={`timesync ${radio.timeSyncOk ? 'ok' : 'bad'}`}
      title={(radio.timeSyncOk ? t('topbar.sync.ok.title') : t('topbar.sync.bad.title')) + owner}
    >
      <span className="dot" />
      {radio.timeSyncOk ? t('topbar.sync.ok.label') : t('topbar.sync.bad.label')}
    </span>
  )
}

/** What a refused Repair clock press says. The backend's codes, each its own sentence. On a
 *  computer driving a station the repair is the station's, and the refusal comes in words
 *  (`api.ts`): those are said as they came. */
function clockRepairRefused(code: unknown): string {
  if (drivesAnotherStation()) return code instanceof Error ? code.message : String(code)
  if (code === 'onAir') return t('topbar.clock.repair.onAir')
  if (code === 'midMessage') return t('topbar.clock.repair.midMessage')
  if (code === 'repairRunning') return t('topbar.clock.repair.running')
  if (code === 'nothingToRepair') return t('topbar.clock.repair.nothing')
  return t('topbar.clock.repair.failed')
}

/** Repair clock, under the chip: the clock check found a real fault Windows can fix (its time
 *  service stopped, a service that has not synchronised, or a clock that just jumped; operator,
 *  2026-10-06: "Only for real faults"), and the fix needs administrator rights. Nexus never asks
 *  for them on its own (operator, 2026-10-06: "Only when you press Repair"), so the fix waits
 *  here for the press, and the line under the button says the prompt is coming before it comes.
 *  While it runs, nothing starts transmitting, and the status lane says so. It is stacked under
 *  the chip because the bar has no width to spare (see `.clock-stack`).
 *
 *  The bar draws it only for the station's own window: a Remote browser could not answer a
 *  prompt on the station's screen, and the command is not in the Remote vocabulary either. It
 *  is disabled while anything is on the air, because a repair can move the clock mid-over; the
 *  backend refuses that too, and this only says so first. */
function ClockRepair({ radio, keyed }: { radio: RadioStatus; keyed: boolean }) {
  const [busy, setBusy] = useState(false)
  const noteId = useId()
  const note = radio.clockOwnerNote?.trim() ? ` (${radio.clockOwnerNote.trim()})` : ''
  const press = () => {
    setBusy(true)
    repairClock()
      .then((took) =>
        took
          ? pushToast(t('topbar.clock.repair.done'), 'success')
          : pushToast(t('topbar.clock.repair.failed'), 'error'),
      )
      .catch((e) => pushToast(clockRepairRefused(e), 'error'))
      .finally(() => setBusy(false))
  }
  return (
    <span className="clock-repair">
      <button
        type="button"
        className="clock-repair-btn"
        disabled={busy || keyed}
        aria-busy={busy}
        aria-describedby={noteId}
        onClick={press}
        title={(keyed ? t('topbar.clock.repair.onAir') : t('topbar.clock.repair.title')) + note}
      >
        {busy ? t('topbar.clock.repair.busy') : t('topbar.clock.repair.label')}
      </button>
      <small id={noteId} className="clock-repair-note">
        {t('topbar.clock.repair.note')}
      </small>
    </span>
  )
}


/** The transmit handlers of the chrome, as props straight from App (never the slice): the four
 *  buttons the screens without a cockpit keep in the second row, and the FT screens' Tx cycle. */
export interface ShellTx {
  onSetTxEnabled: (enabled: boolean) => void
  onSetTune: (on: boolean) => void
  onHaltTx: () => void
  onSetHoldTxFreq: (on: boolean) => void
  onSetTxEven: (even: boolean) => void
  onSetTxCycleAuto: (auto: boolean) => void
}

/** The dial as text: MHz to the Hz, grouped as the cockpits group it (14.074.000). */
function dialParts(mhz: number): { khz: string; hz: string } {
  const hzTotal = Math.round(mhz * 1e6)
  const whole = Math.floor(hzTotal / 1e6)
  const khz = String(Math.floor((hzTotal % 1e6) / 1e3)).padStart(3, '0')
  const hz = String(hzTotal % 1e3).padStart(3, '0')
  return { khz: `${whole}.${khz}`, hz: `.${hz}` }
}

/** The station's own call and grid; with two or more "My station" profiles it IS the picker (the
 *  select stands over the call and grid, out of the bar's line: cockpit-panes.css). */
function StationCall({ c, log }: { c: ShellChrome; log: string | null }) {
  const { stationProfiles, activeStationProfile, stationProfileLocked, onSwitchStationProfile } = c
  const showStationPicker = stationProfiles != null && stationProfiles.length > 1
  // The bar draws only the call and grid, so the tooltip names the profile: two with one call and grid
  // are told apart there.
  const activeProfile = stationProfiles?.find((p) => p.id === activeStationProfile)
  return (
    <span className={`mycall${showStationPicker ? ' mycall-picker' : ''}`}>
      {c.mycall}
      {log === null ? <span className="mygrid">{c.mygrid}</span> : (
        <span className="mygrid shell-logline" role="note" title={t('frame.ownLogbook.title', { name: log })} aria-label={t('frame.ownLogbook.title', { name: log })}>{LOG}</span>
      )}
      {showStationPicker && (
        <select
          className="station-profile-picker"
          aria-label={t('topbar.stationProfile.label')}
          title={[
            activeProfile && t('topbar.stationProfile.active', { name: stationProfileName(activeProfile) }),
            drivesAnotherStation()
              ? t('topbar.stationProfile.atStation')
              : stationProfileLocked
                ? t('topbar.stationProfile.busy')
                : t('topbar.stationProfile.title'),
          ].filter(Boolean).join('\n')}
          disabled={drivesAnotherStation() || stationProfileLocked || !onSwitchStationProfile}
          value={activeStationProfile ?? ''}
          onChange={(e) => onSwitchStationProfile?.(e.target.value)}
        >
          {stationProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {stationProfileName(p)} · {p.call}
            </option>
          ))}
        </select>
      )}
    </span>
  )
}

/** WHOSE LOGBOOK IS OPEN, where it is not the station's: a profile on its own logbook (#738) says so
 *  beside the call, on every screen; no other window has the tag. The operator chip's box: only a small floor
 *  counts toward the bar's line, which always shows LOG, and the name takes the bar's free room, never the room
 *  of a control, the TX lamp or an alarm's flag (cockpit-panes.css `.shell-logtag`). Where the line has no
 *  room even for the floor, LOG stands in the grid's place under the call (StationCall `log`). */
function LogTag({ name }: { name: string }) {
  const cut = [...name]
  return (
    <span className="shell-logtag" data-fit-floor="" role="note" title={t('frame.ownLogbook.title', { name })} aria-label={t('frame.ownLogbook.title', { name })}>
      <span className="shell-logtag-tag">{LOG}</span>
      <span className="shell-logtag-text">{cut.length > LOG_NAME_MAX ? `${cut.slice(0, LOG_NAME_MAX).join('')}…` : name}</span>
    </span>
  )
}

/** WHO IS AT THE KEY (multi-op). Shown when an operator is set, and whenever contest mode is on even
 *  before one is: that is the station where seats get swapped, from every screen. In the bar's free
 *  room, in front of the status lane: it counts only a small floor toward the bar's line and takes
 *  the room the lane would have, up to its text (cockpit-panes.css `.topbar-opchip`). Where that room
 *  is short "OP" gives way first so the call stays whole, then the words end in an ellipsis; the
 *  tooltip and the accessible name keep the whole.
 *
 *  ITS CELL IS RESERVED. With no chip to show, an empty cell of the same floor stands in its place, so
 *  the bar's line (and, where the bar wraps, every line of it) breaks the same with the chip and
 *  without: contest mode coming on can never add a line to the bar and move a Stop TX under it. A starred
 *  contest's reminder stands in that cell, in the chip's own box (CalendarReminder). */
const operatorShown = ({ operator, fdActive }: ShellChrome) => fdActive || (operator != null && operator.trim() !== '')
function OperatorChip({ c }: { c: ShellChrome }) {
  const { operator, operatorRoster, onSetOperator } = c
  const set = operator != null && operator.trim() !== ''
  if (!operatorShown(c)) {
    const empty = <span className="shell-opslot topbar-opchip" data-fit-floor="" aria-hidden="true" />
    return c.onOpenCalendar ? <CalendarReminder box="topbar-opchip" empty={empty} onOpen={c.onOpenCalendar} /> : empty
  }
  return (
    <Menu
      trigger={
        <button
          type="button"
          className="theme-chip op-chip topbar-opchip"
          data-fit-floor=""
          title={set ? t('topbar.operator.title', { call: operator }) : t('topbar.operator.set.title')}
        >
          {set ? (
            <>
              <span className="topbar-opchip-tag">{OP}</span>{' '}
              <span className="topbar-opchip-text">{operator}</span>
            </>
          ) : (
            <span className="topbar-opchip-text">{t('topbar.operator.set')}</span>
          )}
        </button>
      }
      items={[
        // The roster is the operators this log has already seen, so the second and
        // every later seat swap is a click.
        ...(operatorRoster ?? [])
          .filter((o) => o.toUpperCase() !== (operator ?? '').toUpperCase())
          .map((o) => ({
            label: t('topbar.operator.switch', { call: o }),
            onSelect: () => onSetOperator?.(o),
          })),
        // Clearing is only offered when there is something to clear; with nobody set it
        // would be a row that does nothing.
        ...(set ? [{ label: t('topbar.operator.single'), onSelect: () => onSetOperator?.('') }] : []),
        // ...which leaves ONE case with an empty menu, and it is the first event: the
        // roster is built from operators already in the log, so a station that has never
        // logged one opens this chip onto nothing. Say where the first name is typed
        // instead. Disabled on purpose — it is a signpost, not a second control.
        ...((operatorRoster ?? []).length === 0 && !set
          ? [{ label: t('topbar.operator.firstSet'), onSelect: () => {}, disabled: true }]
          : []),
      ]}
    />
  )
}

/** The NOW chips: in the bar's line while they fit. When the line is full they fold in two steps
 *  (`fold`): first everything but the three verdicts goes behind a "Now" button, then the verdicts
 *  too. The button opens what is folded in a panel under the bar; Esc or a press outside closes it and
 *  the keyboard goes back to the button. Every chip is in the panel exactly as it is in the line. */
function NowChips({ c, fold }: { c: ShellChrome; fold: 'none' | 'rest' | 'all' }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus({ preventScroll: true })
    }
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open])
  // Unfolded again (the window grew): the panel has nothing left to hold.
  useEffect(() => {
    if (fold === 'none') setOpen(false)
  }, [fold])
  const chips = (show: 'all' | 'verdicts' | 'rest') => (
    <NowBar
      {...c.now}
      // The Dashboard switch is the bar's own, beside these chips: it never folds with them.
      rail={undefined}
      needsAvailable
      onNavigate={(v) => {
        setOpen(false)
        c.onSelect(v)
      }}
      inBar
      show={show}
    />
  )
  if (fold === 'none') return <div className="shell-now">{chips('all')}</div>
  return (
    <div className="shell-now shell-now-folded" ref={wrap}>
      {fold === 'rest' && chips('verdicts')}
      <button
        ref={button}
        type="button"
        className="shell-now-btn"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={t('frame.now.title')}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="shell-now-word">{t('nowbar.label')}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        // A dialog, not modal: the page behind stays live, and a press outside the panel lands where it was aimed.
        <div id={panelId} className="shell-now-panel" role="dialog" aria-label={t('frame.now.title')}>
          {chips(fold === 'rest' ? 'rest' : 'all')}
        </div>
      )}
    </div>
  )
}

/** THE SLOT TIMING: the countdown to the next slot (where the screen has none of its own), the clock chip
 *  (Repair clock beside it when the clock check found a fault Windows can fix) and DT. The top bar's own, in
 *  its order. */
function SlotTiming({ radio, dtSec, countdown = true }: { radio: RadioStatus; dtSec: number; countdown?: boolean }) {
  return (
    <>
      {countdown && (
        <div className="slot-clock" title={t('topbar.slotClock.title')}>
          <span className="slot-count">{(radio.nextSlotMs / 1000).toFixed(1)}s</span>
          <span className="slot-label">{t('topbar.slotClock.label')}</span>
        </div>
      )}
      {radio.clockRepairAvailable ? (
        <span className="clock-stack">
          <ClockChip radio={radio} />
          <ClockRepair radio={radio} keyed={isOnAir(radio) || radio.tuning} />
        </span>
      ) : (
        <ClockChip radio={radio} />
      )}
      <span className={`dt-readout${Math.abs(dtSec) > 0.5 ? ' bad' : ''}`} title={t('topbar.dt.title')}>
        {dtLabel(dtSec)}
      </span>
    </>
  )
}

/** The slot timing where the row's line cannot hold it beside the transmit buttons (the screens with
 *  no cockpit, a narrow window or long words): it folds behind one button, as the NOW chips fold
 *  behind theirs. The button's face is the clock chip itself, so what the clock check says is still
 *  read from the row (on the tightest line, the chip's dot alone: the sheet clips the words, and the
 *  button keeps them as its name); it opens the whole of the timing in a panel under the row, each part exactly as
 *  it is in the line. Esc or a press outside closes it and the keyboard goes back to the button.
 *
 *  ITS PANEL OUTLIVES A RE-FIT OF THE ROW. The row's fit is taken again from level 0 on a resize or a
 *  chip's new words, and climbs back before paint, so on the way up the timing is drawn in the line for
 *  a measurement. The open state is the row's (`open`), and while the panel is open the folded timing
 *  stays drawn through those passes, unseen (`unseen`: no box, so not measured): the same button, the
 *  keyboard still on it, its Esc still listening. Only where the fit SETTLES with the timing back in the
 *  line does the row close the panel, as the NOW panel closes when its chips unfold. */
function FoldedTiming({ radio, dtSec, countdown = true, open, setOpen, unseen }: { radio: RadioStatus; dtSec: number; countdown?: boolean; open: boolean; setOpen: (open: boolean) => void; unseen: boolean }) {
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus({ preventScroll: true })
    }
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open, setOpen])
  return (
    <div className="shell-timing" ref={wrap} style={unseen ? { display: 'none' } : undefined}>
      <button
        ref={button}
        type="button"
        className="shell-timing-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <ClockChip radio={radio} />
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        // A dialog, as the NOW panel is. Not modal: the page behind stays live.
        <div id={panelId} className="shell-timing-panel" role="dialog" aria-label={t('frame.timing.title')}>
          <SlotTiming radio={radio} dtSec={dtSec} countdown={countdown} />
        </div>
      )}
    </div>
  )
}

/** THE GLOBAL BAR. */
export function GlobalBar() {
  const c = useShellChrome()
  const bar = useRef<HTMLElement>(null)
  // The words' widths change with the language, so the fit is taken again from the top.
  // Taken again when the words change, and when Satellites takes its own place in the bar (one more area).
  const own = useOwnLogbook()
  const fit = useBarFit(bar, `${useLocale()}|${useSatellitesArea()}|${own}`, own === null ? FIT_MAX : FIT.logUnderCall)
  const logUnderCall = fit >= FIT.logUnderCall
  // The window's width class, for the one thing the bar draws by it: the layout switch (below).
  const barVc = useViewportClass()
  const narrowBar = barVc === 'xs' || barVc === 'sm'
  const [version, setVersion] = useState('')
  useEffect(() => {
    appVersion().then(setVersion).catch(() => {})
  }, [])
  if (!c) return null
  const { radio } = c
  const screen = chromeFor(c.view)
  // The readout prints `radio.sideband` — what Nexus BELIEVES the rig is on. The rig can
  // legitimately be somewhere else (it powered up in FM, or the operator turned the mode knob):
  // launch is a read-only act, so Nexus never commands the rig into agreement. Surface the
  // disagreement instead of printing the belief as if it were fact. Display only.
  // On the CW screen the belief is the CW section's mode, not the phone sideband `radio.sideband`
  // carries (#593: it printed USB there and flagged the rig's correct CW in red).
  const believed = c.view === 'cw' ? cwSectionMode(radio.cwKeyer, c.cwReverse, radio.dialMhz) : radio.sideband
  const rigModeMismatch = modeMismatch(radio.rigMode, believed, radio.rigConfirmed)
  // The TX/RX plate asks the arbiter the cockpit header's ON AIR sign asks. It keyed on the FT
  // slot flag alone, so a voice over, CW, a tune or a mic key held at the radio read RX in green
  // under a header saying ON AIR. Display only.
  const onAir = isOnAir(radio)
  const dial = dialParts(radio.dialMhz)
  // The mode beside the dial: the FT screens' is the tier in use, every other screen's the believed mode.
  const dialMode = screen.ft ? c.tier : believed
  const catOk = radio.catOk
  return (
    <header className="shell-bar" ref={bar} data-fit={Math.min(fit, FIT_MAX)}>
      {/* The brand: its version is the first thing to leave a full line, its word the last. */}
      {fit < FIT.noBrand && (
        <span className="shell-brand">
          <span className="logo">{NEXUS}</span>
          {version && fit < FIT.noVersion && <span className="app-version">v{version}</span>}
        </span>
      )}
      <StationCall c={c} log={logUnderCall ? own : null} />
      {own !== null && !logUnderCall && <LogTag name={own} />}
      {c.radios && c.radios.length > 1 && (
        <RadioSwitcher
          radios={c.radios}
          pegged={c.radioPegged ?? false}
          onSwitch={(id) => c.onSetActiveRadio?.(id)}
          onTogglePeg={(on) => c.onSetPegLock?.(on)}
        />
      )}

      <AreaNav />

      <OperatorChip c={c} />

      {/* THE STATUS LANE: ALWAYS DRAWN, and HERE, in front of the group that carries the bar's free
          room. A zero-basis grower takes exactly that room, so nothing after it moves, empty or full
          (cockpit-panes.css `.status-lane`). The TX watchdog's halt is a CRITICAL LANE ITEM (App), not
          a chip of its own; REC rides in the lane too; on the operating screens every critical item
          is also shown beside Stop TX on the TX strip. */}
      <StatusLane
        keepCritical={!screen.alarmCell}
        reminder={c.onOpenCalendar && operatorShown(c) && <CalendarReminder box="status-chip" onOpen={c.onOpenCalendar} />}
        lead={
          radio.qsoRecording ? (
            <button
              type="button"
              className="topbar-rec"
              onClick={() => c.onStopRecording?.()}
              title={t('topbar.recording.title')}
            >
              ● {REC}
            </button>
          ) : undefined
        }
      />

      <span className={`txrx-indicator ${onAir ? 'tx' : 'rx'}`}>{onAir ? TX : RX}</span>

      <div className="shell-dial" title={t('frame.dial.title')}>
        {screen.dialControl ? (
          <FrequencyControl
            channels={c.bandPlan}
            dialMhz={radio.dialMhz}
            band={radio.band}
            mode={radio.sideband}
            variant="compact"
            showModeToggle={false}
            flush
            onSet={c.onSetFrequency}
          />
        ) : (
          <span className="shell-dial-text">
            {dial.khz}
            {/* The Hz are what "the dial readout shortens" drops. */}
            {fit < FIT.shortDial && <span className="shell-dial-hz">{dial.hz}</span>}
            <span className="shell-dial-mode">{dialMode}</span>
          </span>
        )}
        {rigModeMismatch && (
          <span
            className="topbar-rig-mode"
            title={t('topbar.rigMode.title', {
              rig: rigModeMismatch,
              believed,
            })}
          >
            {t('topbar.rigMode.chip', { mode: rigModeMismatch })}
          </span>
        )}
      </div>

      {/* CAT, always: `catDetail` is the backend's own report and passes through verbatim, but for a
          launch Nexus refused itself (`catDetailText`). No CAT configured (VOX) reads a dash. */}
      <span
        className={`shell-cat cockpit-cat ${catOk === true ? 'ok' : catOk === false ? 'bad' : 'na'}`}
        title={
          (radio.catDetail && catDetailText(localizeRefusal(radio.catDetail))) ||
          (catOk === true ? t('cockpit.header.cat.ok.title') : catOk === false ? t('cockpit.header.cat.bad.title') : undefined)
        }
      >
        {catOk === true ? CAT_OK : catOk === false ? CAT_BAD : CAT_NA}
      </span>

      <NowChips c={c} fold={fit >= FIT.foldAll ? 'all' : fit >= FIT.foldRest ? 'rest' : 'none'} />

      {/* THE DASHBOARD SWITCH NEVER LEAVES THE BAR (the maintainer: the dashboard is a critical feature).
          Where the NOW chips fold it stays in the line and becomes its icon alone; the same button,
          name, tooltip and press. Drawn where App hands it over: beside an operating cockpit, in a
          window that can show the rail. */}
      {c.now.rail && <DashboardSwitch rail={c.now.rail} compact={fit >= FIT.foldRest} className="shell-dash" />}

      <ModeBadge />

      <UtcClock />
      {c.showLocalClock && <UtcClock local />}

      {/* THE LAYOUT SWITCH, Full or Simple (shell/LayoutSwitch), the bar's last thing on every screen FROM THE LAPTOP
          WIDTH CLASS UP (md). Like the Dashboard switch it becomes its icon alone where the NOW chips fold. BELOW md IT
          IS NOT DRAWN: there the bar wraps, its second line is the clock's, and a switch on it made the bar taller in
          both layouts (every screen under it scrolled that much more). The Simple layout is not designed for those
          widths; the choice stays in Settings ▸ Appearance ▸ Workspace and in the first-run wizard. */}
      {narrowBar ? null : <LayoutSwitch compact={fit >= FIT.foldRest} />}
    </header>
  )
}

/** The eleven tier pills (xl and up) or the one menu button that stands for them (md and lg, and the
 *  FT screens at the small size). Each menu item keeps its pill's tooltip, the receive-only ones say
 *  so, and the keyboard reaches all eleven. `menuOnly` (the screens that are not FT's): the menu
 *  button at every size, never the pills, so the row there is one line beside the transmit buttons. */
function TierGroup({ tier, onTierChange, menuOnly = false }: { tier: Tier; onTierChange: (t: Tier) => void; menuOnly?: boolean }) {
  // md and lg (features/compactChrome): the eleven tier pills are one menu button. xl and wider keep
  // the pills, which fit there.
  const fold = useCompactChrome().fold || menuOnly
  const currentPill = TIER_PILLS.find((p) => p.tier === tier)
  const modeButton = (
    <button
      type="button"
      className={`tier-btn active tier-menu-btn${fold ? ' tier-menu-folded' : ''}${currentPill && isRxOnly(currentPill.tier) ? ' rx-only' : ''}`}
      title={t('topbar.tier.aria')}
    >
      {currentPill && pillSmall(currentPill) ? <small>{pillSmall(currentPill)}</small> : null}
      {currentPill?.name ?? tier}
      <ChevronDown size={12} aria-hidden="true" />
    </button>
  )
  return (
    <div className="shell-group tier-toggle" role="group" aria-label={t('topbar.tier.aria')}>
      {!fold &&
        TIER_PILLS.map((p) => (
          <button
            key={p.tier}
            type="button"
            className={`tier-btn${tier === p.tier ? ' active' : ''}${isRxOnly(p.tier) ? ' rx-only' : ''}`}
            aria-pressed={tier === p.tier}
            onClick={() => onTierChange(p.tier)}
            title={tierTitle(p)}
          >
            {pillSmall(p) ? <small>{pillSmall(p)}</small> : null}
            {p.name}
          </button>
        ))}
      {/* The one mode button: the mode in use, opening all eleven with their tags. The group's LAST
          child, so every pill keeps its place among its siblings. Drawn where the pills are not
          (the sheet shows it at the small size and where the pills fold). */}
      <Menu
        trigger={modeButton}
        items={TIER_PILLS.map((p) => ({
          label: p.name,
          icon: pillSmall(p) ? <small>{pillSmall(p)}</small> : undefined,
          title: tierTitle(p),
          onSelect: () => onTierChange(p.tier),
        }))}
      />
    </div>
  )
}

/** THE Tx CYCLE (Auto / Tx 1st / Tx 2nd), on the FT screens and beside the transmit buttons of the
 *  screens with no cockpit. The buttons, their order, their handlers and what they set are the top
 *  bar's, untouched. `compact` takes the small captions off the screen at every size, as md and lg do. */
function TxCycle({ radio, tx, compact = false }: { radio: RadioStatus; tx: ShellTx; compact?: boolean }) {
  const fold = useCompactChrome().fold || compact
  // THE SMALL CAPTIONS ("cycle", "even", "odd"), presentation only: at md and lg they are kept for
  // the ear and taken off the screen (`.sr-only`), so the three buttons are their big words alone and
  // each keeps its whole accessible name and tooltip.
  const cycleCaption = fold ? <small className="sr-only" /> : <small />
  return (
    <div className="shell-group tier-toggle tx-period" role="group" aria-label={t('topbar.txCycle.aria')}>
      {/* THREE WHOLE labels, never a stem plus a period token: the <small> is supplied by
          this call site as a marker, so the catalog carries one label per state. */}
      <button
        type="button"
        className={`tier-btn${radio.txCycleAuto ? ' active' : ''}`}
        aria-pressed={radio.txCycleAuto ?? false}
        onClick={() => tx.onSetTxCycleAuto(true)}
        title={t('topbar.txCycle.auto.title')}
      >
        {radio.txCycleAuto ? (
          radio.txEven ? (
            <T k="topbar.txCycle.auto.first" tags={{ s: cycleCaption }} />
          ) : (
            <T k="topbar.txCycle.auto.second" tags={{ s: cycleCaption }} />
          )
        ) : (
          <T k="topbar.txCycle.auto.idle" tags={{ s: cycleCaption }} />
        )}
      </button>
      {/* `derived`: the cycle auto-pick landed on this side (POTA field report — the
          flip on answering a station showed only in the Auto button's small text, so a
          correct flip read as a no-op and got reported as one). Distinct from `active`
          on purpose: active is the operator's LOCK, derived is the sequencer's current
          answer, and dressing one as the other would misreport who chose it. */}
      <button
        type="button"
        className={`tier-btn${!radio.txCycleAuto && radio.txEven ? ' active' : ''}${radio.txCycleAuto && radio.txEven ? ' derived' : ''}`}
        aria-pressed={!radio.txCycleAuto && radio.txEven}
        onClick={() => tx.onSetTxEven(true)}
        title={t('topbar.txCycle.first.title')}
      >
        <T k="topbar.txCycle.first.label" tags={{ s: cycleCaption }} />
      </button>
      <button
        type="button"
        className={`tier-btn${!radio.txCycleAuto && !radio.txEven ? ' active' : ''}${radio.txCycleAuto && !radio.txEven ? ' derived' : ''}`}
        aria-pressed={!radio.txCycleAuto && !radio.txEven}
        onClick={() => tx.onSetTxEven(false)}
        title={t('topbar.txCycle.second.title')}
      >
        <T k="topbar.txCycle.second.label" tags={{ s: cycleCaption }} />
      </button>
    </div>
  )
}

/**
 * THE FOUR TRANSMIT BUTTONS of the screens with no cockpit (Logbook, Awards, Stats, Needed, Spots,
 * DXpeditions, Contest, POTA/SOTA, Memories, Repeaters, Settings), at the right end of the second
 * row. They are the top bar's four, moved: the same order (TX On/Off, Tune, Stop TX, Hold Tx), the
 * same names and tooltips, the same handlers, the same `data-stop-control` on Stop TX. (Satellites' row
 * has Stop TX alone, `stopTx` in screenChrome.)
 *
 * ⚠️ DEFERRED from the i18n move, the first three: TX On/Off's tooltip states the abort semantics,
 * Tune keys a carrier and Stop TX cuts an over in flight. They move in the transmit-path batch — see
 * this file's header.
 */
function TxCluster({ radio, tier, tx }: { radio: RadioStatus; tier: Tier; tx: ShellTx }) {
  // The engine refuses to arm TX on a receive-only tier; don't offer the control.
  // Stop TX stays live — disarming is always allowed, and it is the operator's way
  // out if they switched tiers mid-over.
  const noTx = isRxOnly(tier)
  // WHY a mode cannot transmit — prose about the MODE, shown on every control it disables.
  const NO_TX_WHY = t('topbar.rxOnly.why')
  return (
    <div className="op-controls shell-tx" role="group" aria-label={t('topbar.txControls.aria')}>
      <button
        type="button"
        className={`op-btn monitor${radio.txEnabled ? ' on' : ''}`}
        aria-pressed={radio.txEnabled}
        onClick={() => tx.onSetTxEnabled(!radio.txEnabled)}
        disabled={noTx}
        title={
          noTx
            ? NO_TX_WHY
            : radio.txEnabled
            ? 'Transmit ENABLED — your queued message will go out. Click to disable: an FT over already in flight finishes, then TX stays off (Stop TX is the immediate halt). Receive keeps decoding either way.'
            : 'Transmit DISABLED — receive keeps decoding. Click to enable transmit (WSJT-X "Enable Tx").'
        }
      >
        {radio.txEnabled ? 'TX On' : 'TX Off'}
      </button>
      <button
        type="button"
        className={`op-btn tune${radio.tuning ? ' keyed' : ''}`}
        aria-pressed={radio.tuning}
        onClick={() => tx.onSetTune(!radio.tuning)}
        disabled={noTx}
        title={noTx ? NO_TX_WHY : txOtherDialWords(radio) ?? 'Key a tune carrier'}
      >
        Tune
      </button>
      <StopTxButton onStop={tx.onHaltTx} />
      <button
        type="button"
        className={`op-btn hold${radio.holdTxFreq ? ' on' : ''}`}
        aria-pressed={radio.holdTxFreq}
        // Named by the plain label in both states: the pressed state says the rest.
        aria-label={t('topbar.holdTx.label')}
        onClick={() => tx.onSetHoldTxFreq(!radio.holdTxFreq)}
        title={t('topbar.holdTx.title')}
      >
        {radio.holdTxFreq ? t('topbar.holdTx.on.label') : t('topbar.holdTx.label')}
      </button>
    </div>
  )
}

/** The gear: one icon button, named and titled with where it goes ("FT8 / FT4 settings"). */
function Gear({ home, onOpen }: { home: string | null; onOpen: () => void }) {
  const label = gearLabel(home)
  return (
    <button type="button" className="theme-chip shell-gear" aria-label={label} title={label} onClick={onOpen}>
      <SettingsGlyph size={14} aria-hidden="true" />
    </button>
  )
}

/** THE SECOND ROW: the area's sections, then the screen's tools, then (on the screens with no
 *  cockpit) the transmit buttons at the right end. Not drawn on Conditions. `onOpenWelcome` opens the
 *  welcome screen from Help. */
export function SectionRow({ tx, onOpenWelcome, onOpenAbout }: { tx: ShellTx; onOpenWelcome?: () => void; onOpenAbout?: () => void }) {
  const c = useShellChrome()
  const row = useRef<HTMLDivElement>(null)
  // THE ROW'S FIT LEVEL, on the screens with no cockpit from md up (below md the slot timing is not
  // drawn there): where its line cannot hold the sections, the tools and the four transmit buttons,
  // the area's word leaves it, then the slot timing folds behind its button, and then the button and
  // the tools tighten until the row needs no more width than it does without the timing (useBarFit). So the timing never pushes the
  // transmit buttons onto another line. Measured before paint, as the bar's levels are, and taken
  // again when the words, the screen or the size class change. The FT screens keep the timing whole.
  const screen = c ? chromeFor(c.view) : null
  const vc = useViewportClass()
  // The transmit rows from md fold through the timing's levels and then the gear's; every other row
  // that draws the gear has the gear's one level. A row with no gear folds as it always did.
  const txLevels = !!screen?.txCluster && viewportAtLeast(vc, 'md')
  const hasGear = !!c?.onOpenSettings && c.view !== 'settings'
  const gearLevel = txLevels ? ROW_FIT.gearInHelp : ROW_FIT_PLAIN.gearInHelp
  // THE ROW'S LAST FOLD, where a screen has a board control: its factory segments leave the line for the control's
  // menu (which lists every board, ticked), after everything else has folded. The row stands over the transmit strip,
  // so it must never take a second line: FT's did at 1366 px in Italian and Russian with the gear already in Help.
  const rowFolds = hasGear ? gearLevel : txLevels ? ROW_FIT.tight : 0
  // FROM md ONLY. Below it the row takes the lines it needs, as it always has, and the frames under it are sized
  // for that: folding there made the row a line shorter, and at 1536×864 at 175 % CW's frame then stood exactly on
  // its dock's fold threshold, so Stop TX stood in one place as the screen opened and in another after any change
  // (radioframe probe).
  const boardsLevel = screen?.boardTools && viewportAtLeast(vc, 'md') ? rowFolds + 1 : null
  // (The sheet keys the row's other folds on the level's number, so the row's `data-fit` stops at `rowFolds` and
  // this fold has an attribute of its own.)
  const fitMax = boardsLevel ?? rowFolds
  // The folded timing's panel (FoldedTiming): open across the fit's passes, closed where the fit settles with the
  // timing back in the line. Only an open panel is closed: a settle can be heard again and again for one fit (useBarFit),
  // and setting the state each time, even to what it was, renders again and settles again with no end.
  const [timingOpen, setTimingOpen] = useState(false)
  const fit = useBarFit(row, `${useLocale()}|${c?.view}|${vc}|${useSatellitesArea()}`, fitMax, (level) => {
    if (timingOpen && Math.min(level, rowFolds) < ROW_FIT.fold) setTimingOpen(false)
  })
  // The edit bar's row is here: a board can be edited in this window, and the bar stands over the sections' box.
  // Only where the row is drawn: a screen with no row has nowhere for Done to stand.
  const hasRow = !!c && !!screen?.row
  useEffect(() => (hasRow ? mountBoardEditBar() : undefined), [hasRow])
  // (An operating screen's board: a free board's edit bar stands in its own place's bar, the side stage's or
  // Conditions', and this row is then the cockpit's as always.)
  const editSession = useBoardEditSession()
  // …or the board of the section this row belongs to (Satellites), which has no bar of its own.
  const editing = editSession != null && (isOperatingFrame(editSession.frame) || (c != null && editSession.place === `section-${c.view}`))
  // THE ACTIVITY OFFER stands in the same place (components/BoardOffer): one line, once, when an activity starts and a
  // board of this screen carries its tag. Never while a board is edited, and never where there is no row.
  const offer = useBoardOffer(hasRow && c ? c.view : '')
  if (!c || !screen) return null
  if (!screen.row) return null
  const { radio, link } = c
  const area = areaById(areaOf(c.view))
  // THE GEAR'S PLACE: an icon button, first in the tools, one click on every screen. Where the row's
  // line is full it becomes the Help menu's first item instead, the row's LAST fold, so it never pushes
  // the transmit buttons (or anything else) onto another line: past the timing's levels on a transmit
  // row (ROW_FIT.gearInHelp), its one level elsewhere (ROW_FIT_PLAIN). It happens at the app's own fit
  // in every language (FT at 1440×900 from 125 %, Russian on Field Day at 1366×768 175 %…), not only
  // where a long word is. Same landing, same name, either way.
  const gearHome = hasGear ? settingsHomeFor(c.view, c.tier) : undefined
  const gearInMenu = gearHome !== undefined && fit >= gearLevel
  /** The row's level among its own folds (the label, the timing, the gear): the board control's fold is beyond them. */
  const rowFit = Math.min(fit, rowFolds)
  const openGear = () => c.onOpenSettings?.(gearHome ?? '')
  return (
    <div className={`shell-row${screen.ft ? ' shell-row--ft' : ''}${c.view === 'operate' ? ' shell-row--operate' : ''}`} ref={row} data-fit={rowFit} data-boards-folded={boardsLevel != null && fit >= boardsLevel ? '' : undefined}>
      <span className="shell-row-label" aria-hidden="true">
        {areaLabel(area)}
      </span>
      <SectionNav over={editing ? <BoardEditBar /> : (offer ?? undefined)} />

      <div className="shell-tools" data-fit-content="" role="group" aria-label={t('frame.tools.aria')}>
        {/* THE GEAR: Settings at this screen's own settings (settings/gear.ts), first in the tools and
            so never in the transmit cluster, which stands right of them. It opens a screen and sends
            nothing to the radio. Not on Settings itself. */}
        {gearHome !== undefined && !gearInMenu && <Gear home={gearHome} onOpen={openGear} />}
        {/* Help is in the group every screen with a row has, so the guide is one click away there. */}
        <Menu
          trigger={
            <button type="button" className="theme-chip" title={t('topbar.help.label')}>
              {t('topbar.help.label')}
            </button>
          }
          items={[
            ...(gearInMenu ? [{ label: gearLabel(gearHome ?? null), onSelect: openGear }] : []),
            // First: the welcome to this layout, with where everything went (shell/Welcome.tsx).
            ...(onOpenWelcome ? [{ label: t('frame.welcome.menu'), onSelect: onOpenWelcome }] : []),
            { label: t('gettingStarted.title'), onSelect: c.onOpenGuide },
            ...(c.onOpenWalk ? [{ label: t('firstContact.title'), onSelect: c.onOpenWalk }] : []),
            // The legal notices, one item of the menu as the GPL asks (section 0) and as WSJT-X's Help has them.
            ...(onOpenAbout ? [{ label: t('about.title'), onSelect: onOpenAbout }] : []),
            { label: t('support.menu'), onSelect: openDonatePage },
            // Always last: Report a problem (components/ReportProblemDialog), where someone with a problem looks first.
            ...(c.onOpenReport ? [{ label: t('report.menu'), onSelect: c.onOpenReport }] : []),
          ]}
        />
        {/* The outdoor quick toggle: Field must stay one tap away, because the operator who needs
            it is the one who cannot read Settings to find it. */}
        {c.onFieldChange && (
          <button
            type="button"
            title={c.field ? t('topbar.field.on.title') : t('topbar.field.off.title')}
            aria-pressed={c.field === true}
            className={`theme-chip field-chip${c.field ? ' active' : ''}`}
            onClick={() => c.onFieldChange!(!c.field)}
          >
            {t('topbar.field.label')}
          </button>
        )}

        {/* The mode tier and the Tx cycle: whole on Tempo, and in their compact form on the screens with no
            cockpit, where the top bar drew them too. FT draws them in its radio line and its strip. */}
        {screen.tierTools && (
          <>
            <TierGroup tier={c.tier} onTierChange={c.onTierChange} menuOnly={!screen.ft} />
            <TxCycle radio={radio} tx={tx} compact={!screen.ft} />
          </>
        )}
        {/* The slot timing (the countdown, Sync with Repair clock beside it, DT): on the FT screens, and
            on the screens with no cockpit from md up, where the top bar drew it too. There it gives
            way before the transmit buttons would be pushed off the line: it folds behind its button. */}
        {screen.slotTiming && (
          // The row's own level (`rowFit`): the board control's fold, one past it, is not a fold of the timing. An open
          // panel's folded timing stays drawn, unseen, while a re-fit measures the line (FoldedTiming).
          <>
            {rowFit < ROW_FIT.fold && <SlotTiming radio={radio} dtSec={link.dtSec} countdown={screen.slotCountdown} />}
            {(rowFit >= ROW_FIT.fold || timingOpen) && (
              <FoldedTiming radio={radio} dtSec={link.dtSec} countdown={screen.slotCountdown} open={timingOpen} setOpen={setTimingOpen} unseen={rowFit < ROW_FIT.fold} />
            )}
          </>
        )}
        {/* The framed screens' slot (shell/shellSlots): where FT's radio line's station tools, and a digital strip's
            rotor, stand at md. Draws nothing until one holds it. */}
        {screen.boardTools && <ShellSlotHost name="modeTools" className="shell-group mode-tools" />}
        {/* The board tools of the screens in a board frame (FT's layout picker, map and pop-out; Phone's and CW's
            ⊞ Panels): drawn only while the screen's frame holds the slot. */}
        {screen.boardTools && <ShellSlotHost name="boardTools" className="shell-group board-tools" />}

        {/* Live-polled meter (100 ms, lock-free backend) — the meter's own title carries the
            live dB readout, so the wrapper title stays static. While receive audio plays here, the
            meter is also the listening level's button (ListenLevel): the row gets no new width. */}
        {c.listenLevel ? (
          <ListenLevel className="rx-level" level={c.listenLevel.level} onCommit={c.listenLevel.onCommit}>
            <span className="rx-level-label">{RX}</span>
            <LiveLevelMeter label={t('topbar.rxLevel.label')} variant="compact" />
          </ListenLevel>
        ) : (
          <div className="rx-level" title={t('topbar.rxLevel.title')}>
            <span className="rx-level-label">{RX}</span>
            <LiveLevelMeter label={t('topbar.rxLevel.label')} variant="compact" />
          </div>
        )}
      </div>

      {screen.txCluster && <TxCluster radio={radio} tier={c.tier} tx={tx} />}
      {/* Satellites: Stop TX alone, in the same frame at the same end. */}
      {screen.stopTx && (
        <div className="op-controls shell-tx" role="group" aria-label={t('topbar.txControls.aria')}>
          <StopTxButton onStop={tx.onHaltTx} />
        </div>
      )}
    </div>
  )
}
