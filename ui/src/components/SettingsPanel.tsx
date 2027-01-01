import { SettingsPageContext, SettingsPageHead, SettingsSection, SettingsSlots } from './SettingsSection'
import { failureText, localizeRefusal } from '../radioRefusal'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isStreamInput } from '../remote-native/stream-input'
import { useStreamWatched } from '../remote-native/stream-watched'
import { JS8_UNJOINABLE_GROUPS } from '../js8Vocab'
import { js8CqTextRefused } from '../js8Compose'
import { confirmDialog } from '../confirm'
import { DraftNumberInput } from './DraftNumberInput'
import { asksForModel, CopyUsbDetails, detectedName, detectedPair, detectedRows, detectedSide, detectedSound, fromAnotherRadio, isLikeness, keyedElsewhere, NEW_RADIO_BAUD, offersCat, soundOf, useDetectedPick, useLateSoundCard } from './detectedRigs'
import { JtdxDecoderFields } from './JtdxDecoderFields'
import { checkRigForm, blocks, netRigctlSerialPort, dataModePickerShown, APRS_DATA_FM_MODELS, ICOM_LAN_MODELS, NATIVE_CIV_MODELS, NO_CAT_PTT_TRANSCEIVERS, nativeCivBlockedReason, civAddrFieldShown, parseCivAddr, type RigCheck } from '../rigFormChecks'
import {
  getDataFolder,
  fdScoreboardStatus,
  clubFirewallStatus,
  connectWebStatus,
  type FdScoreboardStatus,
  type ConnectWebStatus,
  resetSettings,
  importSettingsBundle,
  setBlockedCalls as apiSetBlockedCalls,
  type SerialPortInfo,
} from '../api'
import type {
  AudioDevices,
  BandChannel,
  CatTestResult,
  DetectedRig,
  FdEventBeacon,
  RadioStatus,
  RouteMode,
  RadioSwitchPolicy,
  ExperienceLevel,
  OsnSettings,
  RoutingRule,
  Settings,
  DataFolderInfo,
  DataFolderLogThere,
} from '../types'
import {
  clearIcomLanPassword,
  icomLanPasswordSaved,
  setIcomLanPassword,
  detectRigs,
  getAllRigModels,
  getPortlessRigModels,
  getCatCwUnprovenRigModels,
  getCatCwNoMorseRigModels,
  getPttMicDataRigModels,
  getAudioDevices,
  getBandPlan,
  getRigModels,
  getSerialPortsDetailed,
  getSettings,
  AT_SHACK_ONLY,
  setRxGain,
  setSettings,
  setTxLevel,
  saveDriveEdit,
  addRadio,
  removeRadio,
  renameRadio,
  setRadioEnabled,
  setActiveRadio,
  setRadioBands,
  setRoutingRules,
  setDefaultRadio,
  setRadioSwitchPolicy,
  setExperienceLevel,
  routePreview,
  type RadioProfilePatch,
  testCat,
  probeCatPorts,
  tciProbe,
  callbookCacheCount,
} from '../api'
import { pushToast, withErrorToast } from '../toast'
import {
  TCI_DEFAULT_HOST,
  TCI_DEFAULT_PORT,
  TCI_DIALECTS,
  TCI_RIG_MODEL,
  TCI_RIG_MODEL_NAME,
  tciDialectShown,
  tciPortForDialect,
  tciProbeMessage,
  tciTrxChoices,
} from '../tci'
// What reads the catalog today: the panel SHELL (its chrome, the tab rail, Save, and the
// toasts/confirms its handlers raise), the whole Appearance tab (Workspace + Features +
// Accessibility), the Logging & Connectors sections above Confirmations (Connections,
// Worked-before (B4) & dupes, Integrations & Feeds, DXKeeper, N3FJP, N1MM+, the LoTW users
// list and the callsign→state database), the Spots & Alerts sections (Pounce + Alerts), the
// Contesting sections migrated with them (Your entry, Field Day, the Contest mode switch now
// under Event, and the rules data in its own section), and the Digital tab — the
// FT8/FT4 section's Logging Behavior, Decoder and Station Housekeeping sub-groups plus JT65,
// MSK144, Beacons, FST4, Q65 and the quick-reply macros. Every remaining tab's fieldsets are
// still hardcoded English and are deliberately outside the i18n guard's scope; see its header.
//
// ⚠️ ONE RANGE IS DELIBERATELY STILL ENGLISH INSIDE A MIGRATED SECTION: Digital's "Transmit &
// Sequencing" and "Auto-CQ & Caller Selection" sub-groups. They are the FT-mode TX / timing /
// QSO-management surface, and they move in the transmit-path batch with the stop-line sweeps
// re-run. The comment beside them says so at the call site.
import { t, type MessageKey } from '../i18n'
import { catDetailText } from '../features/catDetail'
import { useLocale } from '../i18n/useLocale'
import { T } from '../i18n/T'
import { contestName, isFieldDay } from '../fdEvent'

import { loadProfiles, mergeProfile, saveProfile, deleteProfile, type Profile } from '../profiles'
import {
  getAssistanceJournal,
  getConnectionLog,
  getCredentialsStatus,
  CREDENTIALS_CHANGED,
} from '../api'
import { getCallHistoryStatus, getScpStatus } from '../api'
import type { CallHistoryStatus, ScpStatus } from '../types'
import {
  MACRO_COUNTS,
  macroCount,
  type MacroCount,
  type MacroSetId,
} from '../features/macroSets'
import { getLotwUsersStatus, type LotwUsersStatus } from '../api'
import { getDxccEntityNames } from '../api'
import { getFccStatesStatus, type FccStatesStatus } from '../api'
import { getCtyStatus, type CtyStatus } from '../api'
import { getFdRulesStatus, type FdRulesStatus } from '../api'
import { contestWindows, getFdRuleset, previewFdRuleset, type ContestWindow, type FdRulesetDto } from '../api'
import { getTleStatus, type TleStatus } from '../api'
import { discoverFlex } from '../api'
import { onUsbDevicesChanged } from '../features/usbDevices'
import { QuietUsbDevices } from './QuietUsbDevices'
import { civDiagnosticLog, civDiagnosticStatus } from '../api'
import { catTrace, catTraceStatus } from '../api'
import { allTxtLocation, diagLogLocation, recordingsLocation, revealAllTxt, revealDiagLog, revealRecordings } from '../api'
import { drivesAnotherStation } from '../features/durableStore'
import { ShackFilesSave } from './ShackFilesSave'
import { type CloudlogStation } from '../api'
import { findDaxDevices, flexClientServes, flexDaxAudioMissing, isDaxPaired } from '../features/dax'
import type { AppSnapshot, AssistanceEvent, ClubFirewall, ClubLink, ConnEvent, CredStatus, DecodeLoad, FieldDayStatus, FreedvState, ParsecPresence } from '../types'
import { SettingsStation } from './SettingsStation'
import { SettingsHomeTab } from './SettingsHomeTab'
import { pageName, SettingsPageList } from './SettingsPageList'
import { StationHealthProvider } from './StationHealth'
import type { Landing } from '../settings/stationHealth'
import { SettingsContestingTab } from './SettingsContestingTab'
import { SettingsConnections, SettingsLogPrograms } from './SettingsServicesTab'
import { ServiceLine, programState } from './ServiceLine'
import { useSettledColumns } from '../settings/cardColumns'
import { setHelpAlways, useHelpAlways } from '../settings/helpAlways'
import { SettingsLogbookTab } from './SettingsLogbookTab'
import { SettingsRotatorAmpLimits, baudForRotator } from './SettingsRotatorAmpTab'
import { SettingsFeatures, SettingsThisComputer } from './SettingsAppTab'
import { SettingsAppearanceTab, SettingsAccessibility } from './SettingsAppearanceTab'
import { SettingsPounce, SettingsAlerts } from './SettingsSpotsTab'
import { SettingsSatellitesTab } from './SettingsSatellitesTab'
import { SettingsQuickReplies, SettingsWorkingFrequencies } from './SettingsFtTab'
import { SettingsKeyboardTab } from './SettingsKeyboardTab'
import { SettingsCwTab } from './SettingsCwTab'
import { SettingsJs8Tab } from './SettingsJs8Tab'
import { SettingsAprsTab } from './SettingsAprsTab'
import { SettingsSstvTab } from './SettingsSstvTab'
import { SettingsPhoneTab } from './SettingsPhoneTab'
import { SettingsWeakSignalTab } from './SettingsWeakSignalTab'
import { SettingsRemoteTab } from './SettingsRemoteTab'
import {
  FREQ_BANDS,
  positionNameMissing,
  withValidLowTone,
  type FieldKey,
} from './settingsPanelShared'
import { SettingsClusterNodes } from './SettingsClusterNodes'
import { SettingsFreedvList } from './SettingsFreedvList'
import { OsnSettingsSection } from './OsnSettings'
import { markOsnFiguresSeen, markOsnHeardSeen } from '../shell/osnRule'
import { sharePortClash } from './TciServerSettings'
import { getClusterNodes } from '../api'
import type { ClusterNodes } from '../types'
import { SetupHealth } from './SetupHealth'
import type { PaletteRoleId, PaletteSelection } from '../features/paletteRoles'
import { LiveLevelMeter, LiveRxLevelDb, SmeterStatsLine } from './LiveMeters'
import { RxAdvice } from './RxAdvice'
import { TxMeters } from './TxMeters'
import { MiniSpectrum } from './MiniSpectrum'
import { SettingsGroup, SettingsLanding, SettingsOpenTarget, type Landed } from './SettingsGroup'
import { SettingsRail } from './SettingsRail'
import { SettingsSearch } from './SettingsSearch'
import { PageWasUnder } from './SettingsWasUnder'
import { ChangedPage, ChangedRow, SettingsChangedMarks } from './SettingsChanged'
import { tabOf } from '../settings/whatChanged'
import { SettingsSectionList } from './SettingsSectionList'
import { SettingsStatusPane, StatusSlot } from './SettingsStatus'
import { useViewportClass, viewportAtLeast } from '../useViewport'
import { SettingsLicenses } from './SettingsLicenses'
import { ContestOverDialog, contestOverOffer, hasOffer, type ContestOverOffer } from './ContestOverDialog'
import { ContestSetupWizard, SETUP_KEYS } from './ContestSetupWizard'
import { reloadCustomContests, useCustomContests } from '../features/customContests'
import { contestSummaryText } from './ContestView'
import { SECTION_BOX_KEYWORDS, SETTINGS_SECTIONS, resolveTarget, sectionById, sectionsForTab, type SettingsTabId } from '../settings/registry'
import { EXPERIENCE_LEVELS, featurePreset, foldsSettings, screensTurnedOff, startsFolded, targetOpens } from '../settings/experience'
import { describeRadioRouting, ROUTE_MODES, ROUTE_MODE_LABEL, type RouteLine } from '../settings/describeRouting'
import { AntennaFields } from './AntennaFields'
import { RadioSetupWizard } from './RadioSetupWizard'
import { useDriving } from './ThisComputerAudio'
import { asDriveForm, newDriveForm } from '../settings/driveEdit'
import { APPLY_GROUPS, ICOM_LAN_LOGIN, LIVE, LOGIN_NAMES, SAFETY, groupOf, isSafety, SOUND_KEYS, onlyThese, waitingByPage, waits, type ApplyGroup, type LoginGroup, type SettingKey } from '../settings/howSaves'
import { useSaving, type Press, type SaveAnswer, type Saved } from '../settings/useSaving'
import { noteWaiting } from '../settings/waitingNote'
import { SaveBar, SettingsSaving, SettledLine, Waits, savedLine, useOpenGroups, waitingName, type SavingView } from './SettingsSaving'
import { changedSince, inSettingsQueue, mergeKeyEdits, mergeListEdit, osnOn, type OsnSwitch, osnTurnedOff, patchRadio, patchSettings, switchOsnOff, withOsnOff } from '../settings/patch'
import type { FitRule, Scale, ScaleMode } from '../useScale'
import { SCALE_STEPS, fitScale, scaleCeiling } from '../useScale'
import type { Density } from '../useDensity'
import type { TextSize } from '../useTextSize'
import type { Theme, ThemeChoice } from '../useTheme'
import { skinOf, type SkinId } from '../features/skins'
import type { NightChoice } from '../useNight'
import type { Motion } from '../useMotion'
import { FT_PALETTE_SCOPE, getWaterfallPalette, setWaterfallPalette } from '../waterfallPalette'
import { appearanceIn, type Appearance } from '../features/appearanceBackup'
import { useLogbookGlobe } from '../features/logbookGlobe'
import { useReopenWindows } from '../features/windowReopen'
import { useCallCardHover } from '../features/callCardHover'
import { useQsyWipe } from '../features/qsyWipe'
import { useRxLevelLine } from '../features/rxLevelLine'
import type { FeaturesApi } from '../useFeatures'
import { useLayout } from '../features/layout'
import { checkForUpdateManual } from '../features/updateCheck'
import { openDonatePage } from '../features/supportNexus'

// Serial-port examples and walkthroughs are platform prose: a Mac's ports are /dev/cu.* and
// there is no Device Manager, so a "COM16" placeholder or a CP210x "Enhanced" label is a dead
// end there (mac QA audit, 2026-08-17). The check moved to the shared platform module when
// the modifier-chord labels needed it too.
import { IS_LINUX, IS_MAC, IS_WINDOWS } from '../platform'
import { renumberedTwin, showHiddenSpaces } from '../features/audioDeviceTwin'
import { setTxMeterStyle, useTxMeterStyle } from '../txMeterStyle'
import { SLIDER_MAX, levelText, levelToSlider, sliderToLevel } from './listeningLevel'
import { rr73Refused } from './tx4Final'
import { Help, SettingsField, SettingsHelpAlways, SettingsHelpTarget } from './SettingsHelp'

/** The call a running contest entry is operated under, when saving `form` over `saved` would
 *  change the station's call (`mycall`) while the entry runs (the live snapshot, `fieldDay`) and
 *  the Save does not turn the contest off; `null` otherwise. The operator at the key
 *  (`fdOperator`) is not the station's call, and changing it never asks. */
function entryCallChanged(
  saved: Settings | null,
  form: Settings,
  fieldDay: FieldDayStatus | null | undefined,
): string | null {
  if (!fieldDay || !saved || (saved.fdActive === true && !form.fdActive)) return null
  const call = (c?: string | null) => (c ?? '').trim().toUpperCase()
  if (call(form.mycall) === call(saved.mycall)) return null
  return call(fieldDay.entryCall) || call(saved.mycall)
}

interface Props {
  /** The live contest session, for the READ-ONLY role read-out on the Contesting tab.
   *  Optional: this panel is rendered by tests and by the setup wizard with no
   *  snapshot in hand, and a missing session reads as "no role", never as a blank
   *  chip claiming one. */
  fieldDay?: FieldDayStatus | null
  /** This laptop's club link (`AppSnapshot.clubLink`), said in the club section where the
   *  address is typed. Optional for the same reason as `fieldDay`. */
  clubLink?: ClubLink | null
  /** Called after a successful save so the shell can refresh its snapshot. */
  onSaved?: () => void
  /** Report a problem…, beside the diagnostic log's Reveal in folder (components/ReportProblemDialog). */
  onReportProblem?: () => void
  /** "Set it up" on the plug-in message: add a radio and fill in the device on this port (null: several,
   *  so the operator picks one from the list). `look`: the message still waits and the operator came here
   *  unasked, so only the list is shown. */
  plugIn?: { port: string | null; look?: boolean } | null
  /** `plugIn` was taken up: it is for one time. */
  onPlugInTaken?: () => void
  /** Where to land. Accepts a section id (`'audio'`), a tab id, a tab label, a legacy tab name
   * (`'Logbook & QSL'`) or a path (`'Settings ▸ Radio ▸ Audio'`) — see `resolveTarget`. The panel
   * opens that tab, scrolls the section into view and expands it if it is a collapsed
   * disclosure. Undefined keeps the default landing (Station), so every existing caller is
   * unchanged.
   *
   * This is the mechanism the app lacked: ~228 "Settings ▸ …" pointers across the UI, the Rust
   * toasts and the docs told the operator a path in prose and then made them walk it, and the
   * panel had no way to be told where to go. */
  target?: string
  /** Changes with every deep-link request, a repeat of the current `target` included, so the
   * panel moves again after the operator has changed tab since the last one. */
  targetSeq?: number
  /** Live radio status, so the Audio section can show the real RX meter. */
  radio?: RadioStatus
  /** Parsec presence mode as the station reports it (`snap.parsecPresence`), for the readout
   *  under its switch. Absent from tests, the setup wizard and a station older than the mode. */
  parsecPresence?: ParsecPresence | null
  /** A run, a contact or a JS8 message is under way on a station with "My station" profiles
   *  (`snap.stationProfileLocked`): the call field waits. Absent from tests and the wizard. */
  stationProfileLocked?: boolean
  /** The "My station" profile the station is on (`snap.activeStationProfile`). The Station tab's
   *  call, grid, state and power reload when it changes, so a form left open across a switch shows
   *  the profile the station is on. Absent from tests, the wizard and a station with no profiles. */
  activeStationProfile?: string
  /** FreeDV's listeners as the station reports them (`snap.freedv`), for the readout under their
   *  switches. Absent while neither listens, from tests and from an older station. */
  freedv?: FreedvState | null
  /** What the current FT mode's full decode pass costs this computer (`snap.decodeLoad`), for the
   *  readout under the decoder presets. Absent before a pass, from tests and the wizard. */
  decodeLoad?: DecodeLoad | null
  /** The live active radio id (dual-radio). The form reloads when this changes so a switch made from
   * the always-visible TopBar pills while Settings is open can't leave the Rig form stale. */
  activeRadioId?: number
  /** Prove the TX path — keys a bounded tune carrier (behind a confirm dialog) for the Setup Health
   * strip's "Prove TX" button. */
  onProveTx?: () => void
  /** Workspace scale prefs (UI-only — applied live, not via setSettings). */
  scale: Scale
  scaleMode: ScaleMode
  scaleCap: Scale
  onScaleModeChange: (m: ScaleMode) => void
  onScaleCapChange: (c: Scale) => void
  /** The answer to the one-time scaled-display prompt (useScaleFitNotice.ts), shown and changed
   *  under Auto: 'scaled' = the smaller fit, 'classic' = the size Nexus used before. Undefined
   *  where the rule cannot apply (a pop-out, a browser), and with no setter, no row. */
  scaleFitRule?: FitRule
  onScaleFitRuleChange?: (r: FitRule) => void
  /** Shrink to fit (useScale.ts `MAIN_AUTO_FLOOR`): off holds Auto at 100 % or more from 1280 px wide;
   *  on lets it shrink the UI to fit at any width, as it used to. With no setter, no row (and the
   *  floor applies). */
  scaleShrink?: boolean
  onScaleShrinkChange?: (on: boolean) => void
  density: Density
  onDensityChange: (d: Density) => void
  /** #215: text size, Normal / Large / Larger (`useTextSize`). Optional so hosts/tests that do
   *  not wire it render Workspace unchanged, without the row. */
  textSize?: TextSize
  onTextSizeChange?: (s: TextSize) => void
  /** #253: the optional local-time clock beside UTC (UI-only, per machine — `useLocalClock`).
   *  Optional so hosts/tests that do not wire it render Workspace unchanged, without the field. */
  localClock?: boolean
  onLocalClockChange?: (on: boolean) => void
  onResetLayout: () => void
  /** Modular-features API (toggles + profiles). */
  features: FeaturesApi
  /** Re-open the first-run setup wizard. */
  onRerunWizard?: () => void
  /** Theme (Light/Dark/System) — moved here from the top bar (operator, 2026-08-10); the
   * operator's CHOICE, 'system' included, not the resolved theme the page paints. Optional so
   * hosts/tests without theme wiring render the tab unchanged. */
  theme?: ThemeChoice
  onThemeChange?: (t: ThemeChoice) => void
  /** The built-in theme painting on `theme` (features/skins.ts), null for the standard one, and its
   *  setter: owned by App's `useSkin`. Optional like the theme. */
  skin?: SkinId | null
  onSkinChange?: (id: SkinId | null) => void
  /** The theme the page paints, light or dark (System resolved): what Colours names the standard
   *  Light's own colours by. Optional like the theme. */
  paintedTheme?: Theme
  /** #215: Field mode — maximum contrast plus larger type (`useFieldMode`). It shipped as a
   *  chip in the top bar only, which is the other half of why the operator who asked for a
   *  high-contrast, large-text setting could not find one: the two halves of the answer were
   *  Settings ▸ Workspace ▸ UI scale and a chip named for the field, and nothing in Settings
   *  pointed at it. Same optional shape as the theme above. */
  fieldMode?: boolean
  onFieldModeChange?: (on: boolean) => void
  /** #215: high contrast on its own — the same tokens field mode lights, without the larger
   *  auto-fit that comes with it. The size half of the report already had a finer control
   *  (UI scale, just below); this is the half that had none. Same optional shape. */
  highContrast?: boolean
  onHighContrastChange?: (on: boolean) => void
  /** Night — Off / On / Auto at dusk (`useNight`, owned by App): a darker, warmer screen after
   *  dark. `nightGridKnown` is whether Auto has a grid square to go by, so the row can say when
   *  it has none. Same optional shape as the theme. */
  night?: NightChoice
  onNightChange?: (c: NightChoice) => void
  nightGridKnown?: boolean
  /** Settings ▸ Appearance ▸ Colours: the colour-role picks and their setter, owned by App's
   *  `usePaletteRoles`. Optional like the theme, so hosts and tests without the wiring render
   *  the tab unchanged. */
  palette?: PaletteSelection
  onPaletteChange?: (role: PaletteRoleId, presetId: string) => void
  /** Settings ▸ App ▸ Performance ▸ Motion — Follow the computer or Reduce (`useMotion`,
   *  owned by App). Optional like the theme: without it the Performance section is not offered. */
  motion?: Motion
  onMotionChange?: (m: Motion) => void
}

// TODO (spec §6 grid-seed, deferred): pre-suggest the section from the operator's
// Maidenhead grid for single-section US states. This needs grid → lat/lon → state
// polygon lookup (point-in-polygon against us-atlas) → state → section, which is not
// trivially derivable on the frontend today (no `state_for_grid` mirror exists here);
// the honest single-section states are also a subset that a naive map would get wrong.
// Skipping rather than fabricating — the datalist + validation above already make the
// section fast and correct to pick by hand.

// Operator basics (band / dial / sideband are handled by FrequencyControl) live in
// `SettingsStation.tsx` — extracted 2026-08-18 as the i18n pilot, DOM unchanged.

// How transmit is keyed. ⚠️ The `value` is the persisted token the settings file and the radio
// loop read; only the LABEL is prose, and CAT / rigctld / RTS / DTR / VOX inside those labels
// name the keying paths themselves, so they survive translation unchanged.
const PTT_METHODS: { value: string; labelKey: MessageKey }[] = [
  { value: 'cat', labelKey: 'settings.rigControl.ptt.cat' },
  { value: 'rts', labelKey: 'settings.rigControl.ptt.rts' },
  { value: 'dtr', labelKey: 'settings.rigControl.ptt.dtr' },
  { value: 'vox', labelKey: 'settings.rigControl.ptt.vox' },
]

const NUMERIC_KEYS: FieldKey[] = ['dialMhz', 'baud', 'ratedWatts', 'rigctldPort', 'rigModel', 'txWatchdogMin', 'catBrokerPort', 'freedvLogPort', 'tuneTimeoutSecs', 'aprsIsPort', 'aprsIsRadiusKm', 'aprsStationTtlMin', 'contestCqZone', 'contestItuZone', 'ctcssToneHz']

// Standard serial CAT baud rates offered in the Rig baud picker. A rig's manual lists its
// supported rate(s); most modern rigs run 38400 or 115200. Auto-detect may set a value outside
// this list — the picker keeps it as an extra option so it's never silently dropped.
const STANDARD_BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200]

/**
 * The baud a settings file carries when nobody has chosen one — `radioPatch`'s own fallback
 * below, mirroring the Rust default (`tempo-app::settings`, `baud: 38400`).
 */
const APP_DEFAULT_BAUD = 38400

/**
 * The single CAT rate a rig can run — for the rigs whose Hamlib backend states it as a fact.
 *
 * ## THE BASIS RULE. An entry may rest on ONE fact, and this is it.
 *
 * A model is listed **only** when `rigctl -m <model> --dump-caps` against the bundled Hamlib
 * reports `Serial speed: N..N` — `serial_rate_min == serial_rate_max`, the backend saying there
 * is no choice of rate at all. The value is that N. Nothing else may put a rig in this table:
 * not a baud menu out of the radio's manual, not a low declared max, not a make.
 *
 * Picking such a rig sets the baud to N, because on a one-rate rig every other value is a
 * setting that cannot work. There is nothing to protect and so no judgement to get wrong.
 *
 * A rig with **no entry keeps whatever baud is set** and is never touched. Finding a working
 * rate for those is `baud_ladder.rs`'s job — it PROBES, and a probe cannot be wrong about a
 * radio the way a table can.
 *
 * ### Why the rule is this narrow — four rounds, each fixing the last one's rig and breaking a new one
 *
 * The predecessor of this table carried a per-radio `{rates, preferred}` transcribed out of
 * hardware manuals across 61 models, and it clobbered a working setting every round:
 * an FT-847 running 57,600 rewritten to 4,800; an FX-4 (fixed 115,200) shipped unable to talk;
 * three Kenwoods dead on a fresh install; and finally an IC-746 row reading `[9600, 19200]`
 * against a manual (Set Mode item 27) that offers 300/1200/4800/9600/19200/AUTO — so an
 * operator running one at 4,800 was silently moved to 19,200, which is the FT-847 bug again,
 * created by the fix for the FT-847 bug.
 *
 * **The root cause was the data, not the logic.** Hand transcription across 61 models has a
 * failure rate, and each wrong row silently overwrites a radio that was working. So the table
 * now holds only what the backend declares, and is checked against it: the caps of every rig
 * the picker offers are dumped by `scripts/gen-hamlib-serial-speeds.mjs` into
 * `__fixtures__/hamlibSerialSpeeds.json`, and `SettingsPanel.rigpicker.test.tsx` fails if a row
 * appears whose model is not `min == max` there, if its rate is not that value, or if a
 * one-rate rig in the catalog is missing a row. **A row cannot be added from a manual.**
 *
 * ⚠️ Deliberately NOT here, and it stays that way: rigs whose declared max is merely low.
 * Hamlib does not enforce `serial_rate_min`/`_max` — measured, model 3085 opens clean at
 * 115,200 against a declared max of 19,200 — and Nexus drives Icoms past it on purpose (the
 * native CI-V scope REQUIRES 115,200 on an IC-705, and `civ/scope.rs` records an IC-9700
 * verified at 57,600 against a declared 38,400). Only `min == max` is a fact; a range is not.
 */
export const RIG_FIXED_BAUD = new Map<number, number>([
  // Yaesu
  [1002, 4800], // FT-1000
  [1003, 4800], // FT-1000D
  [1004, 4800], // FT-1000MP Mark-V
  [1010, 4800], // FT-736R
  [1014, 4800], // FT-920
  [1015, 4800], // FT-890
  [1016, 4800], // FT-990
  [1021, 4800], // FT-100 / FT-100D
  [1024, 4800], // FT-1000MP
  // Kenwood
  [2005, 4800], // TS-690S
  [2007, 4800], // TS-790
  [2009, 4800], // TS-850
  // Elecraft / Lab599 / BG2FX
  [2021, 4800], // K2
  [2050, 9600], // Discovery TX-500
  [2053, 115200], // FX-4/C/CR/L
  // Icom — the IC-726 alone in its family declares one rate (1200..1200); its
  // IC-725/728/729 siblings are 1200..9600 and are therefore left to the operator.
  [3015, 1200], // IC-726
  // Xiegu
  [3088, 19200], // G90
  // Ten-Tec
  [16001, 57600], // TT-550 Pegasus
  [16002, 57600], // TT-538 Jupiter
  [16007, 1200], // TT-516 Argonaut V
  [16008, 57600], // TT-565/566 Orion I/II
  [16009, 1200], // TT-585 Paragon
  [16011, 57600], // TT-588 Omni VII
  [16013, 57600], // TT-599 Eagle
  // Alinco
  [17001, 9600], // DX-77
  [17002, 9600], // DX-SR8
])

/**
 * The baud to apply when `modelNum` is picked, or `null` to leave the setting alone. Pure, and
 * the whole of the rule in [`RIG_FIXED_BAUD`] — a listed rig has exactly one rate, so it gets
 * it; an unlisted rig has no fact behind it, so it is not touched.
 */
export const baudForRig = (modelNum: number, currentBaud: number): number | null => {
  const only = RIG_FIXED_BAUD.get(modelNum)
  if (only === undefined || only === currentBaud) return null
  return only
}

/** WSJT-X Split Operation choices (Settings ▸ Radio parity). The stored `value` is the token;
 * the label is WSJT-X's own wording for the choice and is prose, named by the hint beside it. */
const SPLIT_MODES: { value: NonNullable<Settings['splitMode']>; labelKey: MessageKey }[] = [
  { value: 'none', labelKey: 'settings.rigControl.split.none' },
  { value: 'rig', labelKey: 'settings.rigControl.split.rig' },
  { value: 'fakeit', labelKey: 'settings.rigControl.split.fakeit' },
]

/** The worldwide 60 m FT8 dial (#175) — `bandplan::SIXTY_M_FT8_WORLDWIDE_MHZ` on the Rust side, which
 *  the band button tunes for a non-US callsign. Shown beside the US row below. */
// SDRconnect as SDRplay ships it: on this computer, its WebSocket API on 5454. The same values as
// the backend's `default_sdrconnect_host` / `SDRCONNECT_DEFAULT_PORT` (settings.rs).
const SDRCONNECT_DEFAULT_HOST = '127.0.0.1'
const SDRCONNECT_DEFAULT_PORT = 5454

// The routing mode classes and their labels live with the plain-words routing description.

/** One routing line (`describeRadioRouting`) in words. */
function routeLineText(l: RouteLine): string {
  switch (l.kind) {
    case 'rule':
      return t('settings.radios.routes.rule', {
        n: l.n,
        bands: l.bands.length ? l.bands.join(', ') : t('settings.routing.rule.summary.anyBand'),
        mode: l.satellite
          ? t('settings.routing.rule.satellite')
          : l.mode
            ? ROUTE_MODE_LABEL[l.mode]
            : t('settings.routing.rule.summary.anyMode'),
      })
    case 'bands':
      return l.bands.join(', ')
    case 'catchAll':
      return t('settings.radios.routes.catchAll')
    case 'default':
      return t('settings.radios.routes.default')
    case 'disabled':
      return t('settings.radios.routes.disabled')
  }
}

/** What the routing sends to a radio, as one line: its rules, its bands, the default. */
function routeListText(lines: RouteLine[]): string {
  return lines.map(routeLineText).join('; ')
}

/** Settings is split into tabbed sections: only the active one renders, so a
 * keystroke re-renders ~one section's worth of inputs instead of the whole panel
 * (fixes typing lag) — and it tames the single-giant-scroll wall. */
// The tabs, in four groups: the station (identity, remote, the radio, satellites) → the modes, one
// tab per screen an operator works from (Phone · CW · FT8 / FT4 · Weak-signal · Keyboard modes ·
// JS8 · SSTV · APRS) → logging (spots and alerts, the logbook, services, contesting) → the program
// (appearance, the app).
//
// The mode tabs replace Digital, which held fourteen sections and was 25 screens long at
// 1366×768; it split along its section boundaries, so no setting changed section. Before that,
// `Modes` was one page carrying eleven fieldsets and `Frequencies` folded into it as "Working
// frequencies (FT8/FT4)" — the table only ever held FT8/FT4 rows while its name promised every
// band plan. The old names land on FT8 / FT4 (`TAB_ALIASES` in settings/registry.ts).
//
// ⚠️ THIS ARRAY MUST STAY A LITERAL `{ id, label }` LIST. `docs-match-code.test.ts:420-484` parses
// it out of this file with a regex and asserts the settings-reference manual's `##` headings equal
// these labels in this order. Importing it from the registry would leave that parser with nothing
// to read; `settings/registry.test.ts` cross-checks the two instead.
type SettingsTab =
  | 'home'
  | 'station'
  | 'radio'
  | 'power'
  | 'antenna'
  | 'ft'
  | 'phone'
  | 'cw'
  | 'keyboard'
  | 'js8'
  | 'sstv'
  | 'aprs'
  | 'weaksignal'
  | 'satellites'
  | 'contesting'
  | 'logbook'
  | 'uploads'
  | 'spots'
  | 'programs'
  | 'remote'
  | 'appearance'
  | 'maps'
  | 'app'

//
// `label` is the ENGLISH source string and stays literal for the two parsers above. What the
// rail RENDERS is `labelKey` when there is one — and five tabs deliberately have none:
// **Phone, CW, JS8, SSTV and APRS are mode names**, invariant technical tokens by the
// same rule that keeps 14.074 MHz out of the catalog, so they render from `label` unchanged in
// every language. The rest are words, and are translated.
const SETTINGS_TABS: { id: SettingsTab; label: string; labelKey?: MessageKey }[] = [
  { id: 'home', label: 'My station', labelKey: 'settings.tabs.home' },
  { id: 'station', label: 'You', labelKey: 'settings.tabs.station' },
  { id: 'radio', label: 'Radio', labelKey: 'settings.tabs.radio' },
  { id: 'power', label: 'Power and safety', labelKey: 'settings.tabs.power' },
  { id: 'antenna', label: 'Antenna and rotator', labelKey: 'settings.tabs.antenna' },
  { id: 'ft', label: 'FT8 and FT4', labelKey: 'settings.tabs.ft' },
  { id: 'phone', label: 'Phone' },
  { id: 'cw', label: 'CW' },
  { id: 'keyboard', label: 'RTTY and PSK', labelKey: 'settings.tabs.keyboard' },
  { id: 'js8', label: 'JS8' },
  { id: 'sstv', label: 'SSTV' },
  { id: 'aprs', label: 'APRS' },
  { id: 'weaksignal', label: 'Weak signal', labelKey: 'settings.tabs.weaksignal' },
  { id: 'satellites', label: 'Satellites', labelKey: 'settings.tabs.satellites' },
  { id: 'contesting', label: 'Contests', labelKey: 'settings.tabs.contesting' },
  { id: 'logbook', label: 'Logbook', labelKey: 'settings.tabs.logbook' },
  { id: 'uploads', label: 'Uploads and lookups', labelKey: 'settings.tabs.uploads' },
  { id: 'spots', label: 'Spots and alerts', labelKey: 'settings.tabs.spots' },
  { id: 'programs', label: 'Other programs', labelKey: 'settings.tabs.programs' },
  { id: 'remote', label: 'Remote', labelKey: 'settings.tabs.remote' },
  { id: 'appearance', label: 'Look', labelKey: 'settings.tabs.appearance' },
  { id: 'maps', label: 'Maps and waterfall', labelKey: 'settings.tabs.maps' },
  { id: 'app', label: 'Nexus itself', labelKey: 'settings.tabs.app' },
]

/** How the OmniRig connection option is offered, as a function of the platform.
 *
 * OmniRig is a Windows COM server, so off Windows the choice cannot work at all. It is still
 * OFFERED — disabled, with the reason in its own label — rather than hidden: OmniRig is named
 * in the rig docs and used by half the Windows logging ecosystem, and an operator who goes
 * looking for it on a Mac must find the answer in the control rather than conclude the build
 * is broken.
 *
 * Pure and takes the platform as an argument so BOTH directions are testable — jsdom is never
 * Windows, so a component-only test could only ever see the disabled half. */
export function omnirigChoiceFor(isWindows: boolean): { disabled: boolean; label: string } {
  return isWindows
    ? { disabled: false, label: t('settings.rigControl.conn.omnirig') }
    : { disabled: true, label: t('settings.rigControl.conn.omnirig.unavailable') }
}

/** [`omnirigChoiceFor`] for the machine this is actually running on. */
export function omnirigChoice(): { disabled: boolean; label: string } {
  return omnirigChoiceFor(IS_WINDOWS)
}

export function radioPatch(s: Partial<RadioProfilePatch>): RadioProfilePatch {
  // `??` only fills genuinely-absent (null/undefined) fields — 0 / '' legit values are preserved.
  return {
    pttMethod: s.pttMethod ?? 'vox',
    rigModel: s.rigModel ?? 0,
    rigModelName: s.rigModelName ?? '',
    serialPort: s.serialPort ?? '',
    pttSerialPort: s.pttSerialPort ?? '',
    baud: s.baud ?? APP_DEFAULT_BAUD,
    // ⚠️ PER-RADIO, so it MUST be here, and Rust carries NO serde default for it — a form that
    // dropped this would fail the whole Save with `missing field ratedWatts` rather than
    // silently resetting a QRP operator's 5 W rating to 100 on every rig-form edit. That
    // loudness is deliberate; see `RadioProfilePatch::rated_watts`.
    ratedWatts: s.ratedWatts ?? 100,
    // Whether the operator typed that rating: the field shows 100 before anyone does, and only
    // this tells a typed 100 from an untouched one. Carried, never invented, like the rating.
    ratedWattsTyped: s.ratedWattsTyped ?? false,
    rigConn: s.rigConn ?? 'serial',
    rigAddr: s.rigAddr ?? '',
    // ⚠️ PER-RADIO, so it MUST be here — see the Flex note below. Which radio inside OmniRig
    // this profile drives is a property of the profile, and dropping it on Save would move an
    // operator's RIG 2 radio silently onto RIG 1.
    omnirigSlot: s.omnirigSlot ?? 1,
    rigctldPort: s.rigctldPort ?? 4534,
    icomNativeCat: s.icomNativeCat ?? false,
    dataModesPlainSsb: s.dataModesPlainSsb ?? false,
    // ⚠️ PER-RADIO, so it MUST be seeded here for the same reason `omnirigSlot` is: the Save
    // path builds a RadioProfilePatch from this form, and a field the form drops is a field
    // the patch blanks on the profile it touches.
    sstvHoldDataSubmode: s.sstvHoldDataSubmode ?? false,
    aprsDataFm: s.aprsDataFm ?? false,
    logStationPowerWithAmp: s.logStationPowerWithAmp ?? false,
    keepSetPower: s.keepSetPower ?? false,
    pcMic: s.pcMic ?? false,
    pcMicDevice: s.pcMicDevice ?? '',
    pcMicGainDb: s.pcMicGainDb ?? 0,
    audioIn: s.audioIn ?? '',
    audioOut: s.audioOut ?? '',
    txLevel: s.txLevel ?? 1,
    rxGain: s.rxGain ?? 1,
    rotatorModel: s.rotatorModel ?? 0,
    rotatorPort: s.rotatorPort ?? '',
    rotatorBaud: s.rotatorBaud ?? 9600,
    rotatorHost: s.rotatorHost ?? '',
    rotctldPort: s.rotctldPort ?? 4533,
    nativeScope: s.nativeScope ?? 'auto',
    // ⚠️ SAME CLASS AS THE FLEX THREE BELOW, and found the same way. `icomDataMode` was absent
    // and Rust defaults it, so every rig-form Save quietly reset the operator's DATA submode to
    // DATA1. `ampModel`/`ampPort` were absent and Rust does NOT default them, so Save failed
    // outright with `missing field ampModel`.
    icomDataMode: s.icomDataMode ?? 1,
    // Per radio, and no serde default on the Rust patch: dropped here, the Save fails loudly.
    civAddr: s.civAddr ?? '',
    // ⚠️ PER-RADIO, and Rust carries no serde default on the PATCH (only on the stored profile, so
    // an old file loads as Front/Mic). Dropping it here would fail the Save loudly rather than
    // quietly put a Rear/Data radio (#381) back on its microphone.
    txAudioSource: s.txAudioSource ?? 'front',
    ampModel: s.ampModel ?? '',
    ampPort: s.ampPort ?? '',
    ampFollowBand: s.ampFollowBand ?? false,
    ampTxDelayMs: s.ampTxDelayMs ?? 0,
    // ⚠️ THE FLEX THREE BELONG HERE, and their absence was silent data loss (2026-08-17 Flex
    // audit). Every save of the rig form while EDITING a non-active radio routes through
    // `persistRadioForm` → `updateRadioProfile(radioPatch(form))`, so a field this function does
    // not return is dropped on Save while the panel reports success — the operator configures
    // radio 2 and radio 1's Flex address is gone. Same class as `pttSerialPort`, and the backend
    // now has a serde-computed guard (`every_per_radio_field_is_reachable_through_the_patch`)
    // that fails when a per-radio field is added without a home in this patch.
    flexRadioIp: s.flexRadioIp ?? '',
    flexNativePan: s.flexNativePan ?? false,
    yaesuRfScope: s.yaesuRfScope ?? false,
    flexNativeAudio: s.flexNativeAudio ?? false,
    flexNativeCat: s.flexNativeCat ?? false,
    flexNativeUnbenched: s.flexNativeUnbenched ?? false,
    icomLanHost: s.icomLanHost ?? '',
    icomLanUser: s.icomLanUser ?? '',
    icomLanPort: s.icomLanPort ?? 50001,
    // The TCI connection, per radio: Rust's defaults where the form has none.
    tciHost: s.tciHost ?? '127.0.0.1',
    tciPort: s.tciPort ?? 50001,
    tciTrx: s.tciTrx ?? 0,
    tciDialect: s.tciDialect ?? 'auto',
    tciAudio: s.tciAudio ?? true,
    tciPan: s.tciPan ?? false,
    tciSpots: s.tciSpots ?? false,
    flexSpots: s.flexSpots ?? false,
  }
}

/** The radio's own serial lines, split, scope source and headphone monitor. ⛔ Not in `radioPatch`, which fills in a
 *  default for what it is not given: a keying line held wrongly keys a transmitter, so a save sends one of these only
 *  where the operator changed it, and the station keeps the rest as that radio has them. */
const OWN_FIELDS = [
  'catRtsKeysPtt',
  'catSerialHandshake',
  'catPttLineState',
  'splitMode',
  'splitDetectEnabled',
  'scopeSource',
  'sdrconnectHost',
  'sdrconnectPort',
  'sdrconnectFollow',
  'monitorEnabled',
  'monitorDevice',
  'monitorLevel',
] as const satisfies readonly (keyof RadioProfilePatch)[]
/** The ones of those that `s` holds. */
const ownFields = (s: Partial<RadioProfilePatch>): Partial<RadioProfilePatch> =>
  Object.fromEntries(OWN_FIELDS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]))
/** The per-radio fields: the ones the rig form shows for ONE radio, which a save sends to that radio. */
const RADIO_FIELDS = [...(Object.keys(radioPatch({})) as (keyof RadioProfilePatch)[]), ...OWN_FIELDS]
/** `changes` split into the radio's own fields and the rest. */
function splitRadioFields(changes: Partial<Settings>): { radio: Partial<RadioProfilePatch>; rest: Partial<Settings> } {
  const radio: Record<string, unknown> = {}
  const rest: Record<string, unknown> = { ...changes }
  for (const key of RADIO_FIELDS) {
    if (key in rest) {
      radio[key] = rest[key]
      delete rest[key]
    }
  }
  return { radio: radio as Partial<RadioProfilePatch>, rest: rest as Partial<Settings> }
}

/** The settings a "My station" profile holds. */
/** What an Undo's own save ends with where the station has been given another value since the Undo was asked. */
const SET_ELSEWHERE = 'set elsewhere since'
const STATION_FIELDS: readonly string[] = ['mycall', 'mygrid', 'opState', 'stationPowerW']
/** One press under way: the settings it sends as they were typed, or the password or key, and its end. */
interface Pressed {
  values: Map<string, string | undefined>
  secret: string | null
  done: Promise<unknown>
}

/** These settings as the station `s` holds them, a radio's own from that radio (nothing where it is gone). */
function heldBy(s: Settings, keys: readonly string[], radio: number | null): Record<string, unknown> {
  const own = radio === null || radio === s.activeRadio ? s : s.radios?.find((r) => r.id === radio)
  return Object.fromEntries(
    keys.map((k) => [k, (((RADIO_FIELDS as string[]).includes(k) ? own : s) as unknown as Record<string, unknown> | undefined)?.[k]]),
  )
}

/**
 * OmniRig's two rig slots, named the way OmniRig's own window names them.
 *
 * Same category as `AMP_FAMILIES`: this is not prose, it is the string an operator reads in
 * ANOTHER program's interface and has to match this picker against. A translated "RIG 1" names
 * nothing in OmniRig, so the label the panel shows is also the label OmniRig shows. Indexed by
 * the stored slot number, which is the `value` beside it.
 */
/** Two programs' own names, the headings of their lines on Services: names, never translated. */
const PROGRAM_NAMES = { wsjtx: 'WSJT-X', hrd: 'HRD Logbook' } as const

/** The Connection choice in the words of its own list, for the settled line. */
const RIG_CONN_WORDS: Record<string, MessageKey> = {
  serial: 'settings.rigControl.conn.serial',
  network: 'settings.rigControl.conn.network',
  omnirig: 'settings.rigControl.conn.omnirig',
  icomlan: 'settings.rigControl.conn.icomlan',
  tci: 'settings.rigControl.conn.tci',
}

const OMNIRIG_SLOTS: Record<1 | 2, string> = { 1: 'RIG 1', 2: 'RIG 2' }

/** The Connections log's lines the operator has dismissed at the foot of Settings, for as long as Nexus runs: the
 *  panel goes with every visit to another screen, and a line read once does not come back with it. */
const dismissedLines = new Set<string>()
const connLine = (e: ConnEvent) => `${e.tsUnix} ${e.message}`

export function SettingsPanel({
  fieldDay,
  clubLink,
  onSaved,
  onReportProblem,
  plugIn,
  onPlugInTaken,
  target,
  targetSeq,
  radio,
  parsecPresence,
  stationProfileLocked,
  activeStationProfile,
  freedv,
  decodeLoad,
  activeRadioId,
  onProveTx,
  scale,
  scaleMode,
  scaleCap,
  onScaleModeChange,
  onScaleCapChange,
  scaleFitRule,
  onScaleFitRuleChange,
  scaleShrink = false,
  onScaleShrinkChange,
  density,
  onDensityChange,
  textSize,
  onTextSizeChange,
  localClock = false,
  onLocalClockChange,
  onResetLayout,
  features,
  onRerunWizard,
  theme,
  onThemeChange,
  skin = null,
  onSkinChange,
  paintedTheme,
  fieldMode = false,
  onFieldModeChange,
  highContrast = false,
  onHighContrastChange,
  night = 'off',
  onNightChange,
  nightGridKnown = false,
  palette,
  onPaletteChange,
  motion = 'system',
  onMotionChange,
}: Props) {
  // Restore-from-backup (#28 item 4). A hidden file input, the same shape the Logbook's ADIF
  // import uses — Tauri has no native picker wired here and this needs none.
  const backupFileRef = useRef<HTMLInputElement | null>(null)
  const onRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // so re-picking the SAME file fires onChange again
    if (!f) return
    // Destructive and not undoable, so it asks — and names what goes, because "restore" sounds
    // additive and is not.
    if (
      !(await confirmDialog({
        title: t('settings.backup.restore.confirm.title', { file: f.name }),
        body: t('settings.backup.restore.confirm.body'),
        confirmLabel: t('settings.backup.restore.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    // In its turn, after everything pressed before it, and no save of this window reads or writes meanwhile.
    await orRefused(() => saving.alone(() => inSettingsQueue(async () => {
      const text = await f.text()
      const snap = await importSettingsBundle(text)
      if (!snap) return
      // The look the file carries (features/appearanceBackup.ts), put back only now that the
      // station has accepted the rest. A backup from before it carries none: nothing changes.
      const look = appearanceIn(text)
      if (look) restoreAppearance(look)
      // Re-read and re-seed the form. Without this the panel goes on rendering the PRE-restore
      // values, so a restore looks like it did nothing — and the stale form is still live, so the
      // next Save writes the old values straight back over the restored ones.
      const fresh = await getSettings()
      loadPage(fresh)
      saving.clearLast()
      onSaved?.()
      pushToast(t('settings.backup.restore.done'), 'success')
      // ⛔ A restore keeps the licence class and the transmit safety as this station has them
      // (`STATION_TX_SAFETY` in the backend), whatever the file says: said every time, so an
      // operator restoring onto a new computer knows to set them here.
      pushToast(t('settings.backup.restore.keptSafety'), 'info')
    })), t('settings.backup.restore.failed'))
  }

  // Reset everything to factory defaults. Destructive, immediate, and the one control in this
  // block an operator can reach by accident, so it confirms through the same danger dialog the
  // restore uses — and the wording points AT the backup beside it, because the machinery that
  // makes this reversible is one button away and there is no excuse not to name it.
  //
  // Reloads the form from the backend rather than trusting the returned snapshot: `reset_settings`
  // runs `ensure_radio_profiles` and friends, so what LANDED is not the bare `Settings::default()`
  // this asked for, and a form seeded from anything else would show a roster the engine is not
  // driving.
  const handleResetConfig = async () => {
    if (
      !(await confirmDialog({
        title: t('settings.backup.reset.confirm.title'),
        body: t('settings.backup.reset.confirm.body'),
        confirmLabel: t('settings.backup.reset.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    // As a restore: in its turn, and alone.
    await orRefused(() => saving.alone(() => inSettingsQueue(async () => {
      if (!(await resetSettings())) return
      const fresh = await getSettings()
      loadPage(fresh)
      saving.clearLast()
      onSaved?.()
      pushToast(t('settings.backup.reset.done'), 'success')
    })), t('settings.backup.reset.failed'))
  }
  // D#278: browser-local display preference, not a Settings field — no save round-trip.
  const [logbookGlobe, setLogbookGlobe] = useLogbookGlobe()
  const [reopenWindows, setReopenWindows] = useReopenWindows()
  // Browser-local like the globe: whether resting the pointer on a call opens its station card.
  const [callCardHover, setCallCardHover] = useCallCardHover()
  const [qsyWipe, setQsyWipe] = useQsyWipe()
  const [rxLevelLine, setRxLevelLine] = useRxLevelLine()
  // Browser-local too (txMeterStyle.ts): how the TX meters are drawn.
  const txMeterStyle = useTxMeterStyle()
  // APPEARANCE IN THE BACKUP (features/appearanceBackup.ts). The look on screen, as the backup
  // carries it: what this host wires, both waterfall palettes and the Logbook globe — and, by
  // design, not Field mode or UI scale. A restore puts it back through the very setters the rows
  // use, so it lands exactly as a tap on each row would, storage and screen together.
  const appearanceNow = (): Partial<Appearance> => {
    const a: Partial<Appearance> = {
      density,
      waterfallPalette: getWaterfallPalette(),
      ftWaterfallPalette: getWaterfallPalette(FT_PALETTE_SCOPE),
      logbookGlobe,
      txMeterStyle,
    }
    if (theme) a.theme = theme
    if (onSkinChange) a.skin = skin
    if (onHighContrastChange) a.highContrast = highContrast
    if (onNightChange) a.night = night
    if (textSize) a.textSize = textSize
    if (onMotionChange) a.motion = motion
    if (palette) a.colours = { ...palette }
    return a
  }
  const restoreAppearance = (a: Partial<Appearance>) => {
    if (a.theme) onThemeChange?.(a.theme)
    // A built-in theme paints only on its base, so the base comes with it whatever the file's
    // theme says; null is the standard theme. A backup from before the themes has no `skin`.
    if (a.skin !== undefined && onSkinChange) {
      const s = skinOf(a.skin)
      if (s) onThemeChange?.(s.base)
      onSkinChange(s?.id ?? null)
    }
    if (a.highContrast !== undefined) onHighContrastChange?.(a.highContrast)
    if (a.night) onNightChange?.(a.night)
    if (a.textSize) onTextSizeChange?.(a.textSize)
    if (a.density) onDensityChange(a.density)
    if (a.motion) onMotionChange?.(a.motion)
    if (a.colours && onPaletteChange) {
      for (const [role, preset] of Object.entries(a.colours)) onPaletteChange(role as PaletteRoleId, preset)
    }
    if (a.waterfallPalette) setWaterfallPalette(a.waterfallPalette)
    if (a.ftWaterfallPalette) setWaterfallPalette(a.ftWaterfallPalette, FT_PALETTE_SCOPE)
    if (a.logbookGlobe !== undefined) setLogbookGlobe(a.logbookGlobe)
    if (a.txMeterStyle) setTxMeterStyle(a.txMeterStyle)
  }
  const [form, setForm] = useState<Settings | null>(null)
  // The form this instant: `setForm`'s value before it is drawn, for a save that follows another at once.
  const formRef = useRef<Settings | null>(null)
  // What was pressed and is not answered yet (`answering`), and whether the page has gone meanwhile.
  const pressedRef = useRef(new Set<Pressed>())
  const goneRef = useRef(false)
  // The last SET pressed on each login: the next one on it waits for its answer.
  const loginTurns = useRef(new Map<LoginGroup, Promise<unknown>>())
  // What the operator gave up when asked, as it was typed then (`agree`).
  const agreedRef = useRef(new Map<string, string>())
  formRef.current = form
  // The operator's own answer on the network's decodes switch in this form, or null before one. It lives as long
  // as the form does: the network's section is drawn only while the App tab shows, and an answer it kept itself
  // was forgotten on leaving the tab while the form's unsaved no lived on, so another switch re-ticked it. And no
  // longer: every place that loads the whole form and its saved copy from disk (first load, Restore, Reset, the
  // active radio changing, Make active, Load profile) clears it, so an answer given to one form never acts on another.
  const [osnHeardChoice, setOsnHeardChoice] = useState<boolean | null>(null)
  // The same for the band figures ("Use" / "Stop using the band figures"), cleared in the same places.
  const [osnFiguresChoice, setOsnFiguresChoice] = useState<boolean | null>(null)
  // The network's table as it was saved before a switch was turned off on this page, which acts at once (`osnOff`): what
  // a switch turned on again gives back, waiting for Apply. A yes to the figures or the decodes that was not given
  // before the switch went off is not given by turning it on again. Ends with an Apply of the network, and with the form.
  const osnStoodRef = useRef<OsnSettings | undefined>(undefined)
  // The switches being turned off at this moment.
  const osnGoingRef = useRef<OsnSwitch[]>([])
  // The RTTY Low tone box's text while it is being edited (null = show the form's value): lets the
  // operator clear it to type a new number while only a valid tone ever reaches the form.
  const [lowToneText, setLowToneText] = useState<string | null>(null)
  // From a computer driving the station, the read names the settings a save from there keeps as
  // the station has them (`stationOnlySettings`): each shows here read-only, and says so, instead
  // of taking an edit the save would quietly put back. At the station the read names none.
  const stationOnly = (key: FieldKey) => form?.stationOnlySettings?.includes(key) === true
  const locked = (key: FieldKey) => stationOnly(key)
  const setAtStation = (key: FieldKey) =>
    stationOnly(key) ? (
      <span className="settings-hint" data-set-at-station={key}>{t('settings.stationOnly.hint')}</span>
    ) : null
  // The settings each radio keeps for itself, with more than one radio: whose they are. On the Radio page they are the
  // picked radio's (`pickedRadio`). On the other pages (the keyers, the power caps) they are the radio in use's; a
  // switch brings the other radio's own (`thisRadio`).
  const pickedRadio = () =>
    (form?.radios?.length ?? 0) < 2 ? null : (
      <span className="settings-hint" data-this-radio="">{t('settings.thisRadio.hint', { name: pickedRadioName })}</span>
    )
  const thisRadio = () => {
    const radios = form?.radios ?? []
    if (radios.length < 2) return null
    const name = radios.find((r) => r.id === form?.activeRadio)?.name ?? ''
    if (editingOtherRadio) {
      return <span className="settings-hint" data-this-radio="">{t('settings.thisRadio.other', { name, picked: pickedRadioName })}</span>
    }
    return <span className="settings-hint" data-this-radio="">{t('settings.thisRadio.hint', { name })}</span>
  }
  // #289 — the data + log folder. Read once when Settings opens; a change applies at the next
  // launch, so the readout keeps saying what THIS run is using until then.
  const [dataFolder, setDataFolderInfo] = useState<DataFolderInfo | null>(null)
  const [dataFolderPath, setDataFolderPath] = useState('')
  const [dataFolderNote, setDataFolderNote] = useState<string | null>(null)
  // The log a copy would have replaced, and the folder it is in: said until another is typed.
  const [inTheWay, setInTheWay] = useState<{ folder: string; log: DataFolderLogThere } | null>(null)
  useEffect(() => {
    let live = true
    getDataFolder()
      .then((info) => { if (live) setDataFolderInfo(info) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  // The blocklist editor's text — its OWN write path (apiSetBlockedCalls, the narrow
  // verb), never the form save: the engine deliberately ignores blockedCalls in a
  // whole-struct save so a stale form can't revert a mid-QSO Alt-click. Seeded from the
  // loaded settings; "unsaved" only relative to its own Apply.
  const [blockedText, setBlockedText] = useState<string | null>(null)
  // The layout on screen (features/layout): Simple's UI scale never goes below 100 %.
  const layout = useLayout()
  // Highest scale the CURRENT window can auto-fit (Auto never upscales past what
  // fits, and without Shrink to fit never goes below 100). Cap chips above this are
  // dead — they all yield this same scale — so we disable them and say why (operator
  // report: "150 isn't bigger than 175"). Tracks live: a bigger window / monitor
  // re-enables the higher chips.
  const MAX_STEP = SCALE_STEPS[SCALE_STEPS.length - 1]
  const [windowFit, setWindowFit] = useState<Scale>(() =>
    fitScale(window.innerWidth, window.innerHeight, MAX_STEP),
  )
  // The window's width as state, so crossing 1280 re-renders even when the fit stays: under 1280 wide
  // Auto shrinks with Shrink to fit off too (useScale.ts `MAIN_HOLD_WIDTH`), and the scaled-display
  // rule is live there.
  const [winW, setWinW] = useState(() => window.innerWidth)
  // The comfort-floor ceiling (useScale.ts `scaleCeiling`): no step above it is offered, Manual
  // or Auto cap, because it would leave the layout less than 1366×768 of room in this window.
  // useScale clamps a stored choice above it; this keeps the picker from offering one.
  const [floorCeil, setFloorCeil] = useState<Scale>(() =>
    scaleCeiling(window.innerWidth, window.innerHeight),
  )
  useEffect(() => {
    const onResize = () => {
      setWindowFit(fitScale(window.innerWidth, window.innerHeight, MAX_STEP))
      setWinW(window.innerWidth)
      setFloorCeil(scaleCeiling(window.innerWidth, window.innerHeight))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [MAX_STEP])
  // Re-render the panel when the language changes, so the picker's own labels switch with it
  // (the panel is the one screen guaranteed to be open at that moment).
  const locale = useLocale()
  const [allTxtPath, setAllTxtPath] = useState('')
  const [diagLogPath, setDiagLogPath] = useState('')
  const [recordingsPath, setRecordingsPath] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'saving' | 'saved'>('loading')
  const [error, setErrorText] = useState<string | null>(null)
  const errorRef = useRef('')
  const setError = (text: string | null) => {
    if (text) errorRef.current = text
    setErrorText(text)
  }
  const [rigModels, setRigModels] = useState<[number, string][]>([])
  // Full Hamlib catalog (thousands of entries) — fetched lazily only when the
  // operator checks "Show all models", so the common case (curated ~50) stays fast.
  const [allRigModels, setAllRigModels] = useState<[number, string][]>([])
  const [allRigModelsLoading, setAllRigModelsLoading] = useState(false)
  const [showAllRigModels, setShowAllRigModels] = useState(false)
  // Rig-picker search text. The picker itself STAYS a native <select>: that is the control a
  // screen reader can actually work: on the Chromium/WebView2 IA2 bridge JAWS reads, a
  // <select> is a first-class combobox — name, current value, "n of m", and JAWS's own
  // first-letter type-ahead. An <input list> + <datalist> would let a name be typed, but its
  // suggestion popup is browser chrome rather than DOM and is not put on that bridge, so a
  // blind operator gets an edit box that silently offers nothing (and the datalist submits a
  // LABEL, not the model number this field stores). A11y here is always-on, never a mode
  // (0.9.6 design rule), so searchability arrives as a filter field that narrows the options.
  const [rigFilter, setRigFilter] = useState('')
  // The alert scope's entity picker (#174). A FILTER over real <option>s, never an <input list>
  // — the same a11y ruling as the rig picker directly above: a datalist's suggestion popup is
  // browser chrome, not DOM, so it never reaches the screen-reader bridge. The full DXCC table
  // is fetched lazily, only once the operator types, so nobody pays for a picker they never open.
  const [alertEntityFilter, setAlertEntityFilter] = useState('')
  const [dxccEntityNames, setDxccEntityNames] = useState<string[]>([])
  const [serialPorts, setSerialPorts] = useState<string[]>([])
  /** Findings from the last save attempt — warnings stay visible after a save that proceeded. */
  const [rigChecks, setRigChecks] = useState<RigCheck[]>([])
  /** Models needing no serial port, from the backend. Empty = rule unread; see checkRigForm. */
  const [portlessRigModels, setPortlessRigModels] = useState<number[]>([])
  /** Models whose CAT CW keyer is unproven and cannot report its own failure, from the backend.
   *  Empty = rule unread, and no caution is shown. Notice only — never blocks a save. */
  const [catCwUnprovenModels, setCatCwUnprovenModels] = useState<number[]>([])
  /** Rig models whose Hamlib has no send_morse, so the CAT keyer can never key them, from the
   *  backend. Empty = rule unread, and no notice is shown. Notice only — never blocks a save. */
  const [catCwNoMorseModels, setCatCwNoMorseModels] = useState<number[]>([])
  /** Models whose CAT PTT can key the radio's MIC or DATA input (#381), from the backend. Empty =
   *  rule unread, and no radio is offered "Transmit audio source", so every one keys Front/Mic. */
  const [pttMicDataModels, setPttMicDataModels] = useState<number[]>([])
  // Port -> USB product label ("USB-Enhanced-SERIAL-B CH342"), so the picker can tell a
  // dual-serial rig's two interfaces apart (Xiegu CAT is on SERIAL-B).
  const [portLabels, setPortLabels] = useState<Record<string, string>>({})
  /**
   * The port rows exactly as the backend sent them, kept ALONGSIDE the names and labels above
   * rather than replacing them. The pickers keep working on plain strings; only the two pre-save
   * topology checks read these, and they read optional fields that are absent on every platform
   * that cannot prove USB topology. See `checkRigForm`.
   */
  const [portInfos, setPortInfos] = useState<SerialPortInfo[]>([])
  const applyPorts = (infos: SerialPortInfo[]) => {
    setSerialPorts(infos.map((i) => i.name))
    setPortLabels(Object.fromEntries(infos.map((i) => [i.name, i.label])))
    setPortInfos(infos)
  }
  // Native CI-V bus diagnostic log: null = off, string = the log file path while capturing.
  // Transient (not persisted) — a support tool the operator arms to capture a fault. The
  // backend keeps logging while Settings is closed (so the operator can go transmit), so the
  // toggle reads its real state on mount instead of resetting to "off" on every return here.
  const [civLogPath, setCivLogPath] = useState<string | null>(null)
  // Record CAT traffic: the seconds the backend's trace has left, 0 = off. Not a setting (off at
  // every launch); read on mount and, while on, every 15 s so the minutes left count down and a
  // trace that turned itself off reads as off.
  const [catTraceLeft, setCatTraceLeft] = useState(0)
  const catTraceOn = catTraceLeft > 0
  useEffect(() => {
    let alive = true
    const read = () => {
      catTraceStatus()
        .then((secs) => {
          if (alive) setCatTraceLeft(secs)
        })
        .catch(() => {})
    }
    read()
    const timer = catTraceOn ? window.setInterval(read, 15_000) : undefined
    return () => {
      alive = false
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [catTraceOn])
  useEffect(() => {
    let alive = true
    civDiagnosticStatus()
      .then((p) => {
        if (alive) setCivLogPath(p === '' ? null : p)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  useEffect(() => {
    let alive = true
    allTxtLocation()
      .then((p) => {
        if (alive) setAllTxtPath(p)
      })
      .catch(() => {})
    diagLogLocation()
      .then((p) => {
        if (alive) setDiagLogPath(p)
      })
      .catch(() => {})
    recordingsLocation()
      .then((p) => {
        if (alive) setRecordingsPath(p)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  const [profiles, setProfiles] = useState<Profile[]>(() => loadProfiles())
  const [selectedProfile, setSelectedProfile] = useState('')
  const [newProfileName, setNewProfileName] = useState('')
  const [bandPlan, setBandPlan] = useState<BandChannel[]>([])
  // Device NAMES (the values stored in settings and resolved at open time) kept separate
  // from their display labels — the same split `applyPorts` uses for serial ports above.
  // Every option builder, `includes()` guard and DAX matcher below therefore keeps working
  // on plain strings; only what the operator READS comes from the label map.
  const [audio, setAudio] = useState<{ input: string[]; output: string[] }>({ input: [], output: [] })
  // Device name -> human label, kept PER DIRECTION. On Windows/macOS they are the same
  // string; on Linux the name is an ALSA PCM name and the label is the card description —
  // and one PCM can legitimately read differently in the two lists, because the label
  // shortens only where its card is unambiguous within that list. On the reported machine
  // `plughw:CARD=Generic,DEV=0` is the card's only capture entry ("HD-Audio Generic") but
  // one of two playback entries ("HD-Audio Generic, ALC1220 Analog"). A single merged map
  // showed the output's label in the input picker (caught by the new picker test).
  const [audioLabels, setAudioLabels] = useState<{
    input: Record<string, string>
    output: Record<string, string>
  }>({ input: {}, output: {} })
  /** The device rows as sent, for the same-radio check only — see `portInfos` above. */
  const [audioInfos, setAudioInfos] = useState<AudioDevices>({ input: [], output: [] })
  const applyAudio = (d: AudioDevices) => {
    setAudioInfos(d)
    setAudio({ input: d.input.map((x) => x.name), output: d.output.map((x) => x.name) })
    setAudioLabels({
      input: Object.fromEntries(d.input.map((x) => [x.name, x.label])),
      output: Object.fromEntries(d.output.map((x) => [x.name, x.label])),
    })
  }
  const [portsLoading, setPortsLoading] = useState(false)
  const [audioLoading, setAudioLoading] = useState(false)
  const [detected, setDetected] = useState<DetectedRig[]>([])
  const [detectedFlex, setDetectedFlex] = useState<{ model: string; nickname: string; ip: string }[]>([])
  const [detecting, setDetecting] = useState(false)
  const [catTesting, setCatTesting] = useState(false)
  const rigModelRef = useRef<HTMLSelectElement>(null)
  const detectedPick = useDetectedPick(rigModelRef)
  const [catResult, setCatResult] = useState<CatTestResult | null>(null)
  // Seconds into a port Auto-test, null when none runs. It waits for each throwaway rigctld to
  // listen, so a port nothing answers on takes over a minute: a counting line says it is working.
  const [autoTestSecs, setAutoTestSecs] = useState<number | null>(null)
  const autoTesting = autoTestSecs != null
  useEffect(() => {
    if (!autoTesting) return
    const id = window.setInterval(() => setAutoTestSecs((s) => (s == null ? s : s + 1)), 1000)
    return () => window.clearInterval(id)
  }, [autoTesting])
  // Connections visibility: stored-credential status + the rolling event log —
  // the answer to "I hit save and couldn't tell anything happened".
  const [creds, setCreds] = useState<CredStatus[]>([])
  // When that read answered: My station's light on it goes out of date.
  const [credsAt, setCredsAt] = useState<number | null>(null)
  // ARRL LoTW user-activity list (the decode/roster LoTW marks).
  // Rotator "Other model" entry: UI mode + text live in LOCAL state so a
  // sentinel can never leak into the form (review catch: -1 in the payload
  // failed serde's u32 and rejected the ENTIRE settings save).
  // Find-my-Flex discovery (network rig section).
  const [rotOther, setRotOther] = useState(false)
  const [rotCustom, setRotCustom] = useState('')
  const [lotwUsers, setLotwUsers] = useState<LotwUsersStatus | null>(null)
  const [lotwFetching, setLotwFetching] = useState(false)
  useEffect(() => {
    getLotwUsersStatus()
      .then(setLotwUsers)
      .catch(() => {})
  }, [])
  // FCC callsign→state index (drives New-State on grid-less cluster/CW/SSB spots).
  const [fccStates, setFccStates] = useState<FccStatesStatus | null>(null)
  const [fccFetching, setFccFetching] = useState(false)
  useEffect(() => {
    getFccStatesStatus()
      .then(setFccStates)
      .catch(() => {})
  }, [])
  // AD1C cty.dat country file (DXCC entity resolution) — the resolver is set once at
  // launch, so a downloaded update applies at the NEXT launch and the row says so.
  const [ctyStatus, setCtyStatus] = useState<CtyStatus | null>(null)
  const [ctyFetching, setCtyFetching] = useState(false)
  useEffect(() => {
    getCtyStatus()
      .then(setCtyStatus)
      .catch(() => {})
  }, [])
  // Contest rules data. A build with the rules-signing key checks by itself and puts a newer file
  // in use at once; one without checks only on the button, and a download applies at the next
  // start. `fdRules.keyed` says which, and every line of the section follows it.
  const [fdRules, setFdRules] = useState<FdRulesStatus | null>(null)
  const [fdRulesFetching, setFdRulesFetching] = useState(false)
  // Why the last check from this page failed. The toast is gone in seconds; this stays under the
  // status line until a check works or the page is closed. Never stored.
  const [fdRulesFailed, setFdRulesFailed] = useState<string | null>(null)
  // Club-sync discovery ("Find club events"): null = never scanned, [] = a
  // scan that heard nothing (shown honestly — AP-isolated Wi-Fi eats broadcast,
  // which is why the manual host:port field always remains).
  const [fdScan, setFdScan] = useState<FdEventBeacon[] | null>(null)
  const [fdScanBusy, setFdScanBusy] = useState(false)
  // The spectator scoreboard's bound state (the URL for the TV / the bind
  // error). Polled only while the Contesting tab shows the enabled toggle,
  // so an idle Settings panel costs nothing — the effect sits below the
  // `tab` declaration it reads.
  const [fdBoard, setFdBoard] = useState<FdScoreboardStatus | null>(null)
  useEffect(() => {
    getFdRulesStatus()
      .then(setFdRules)
      .catch(() => {})
  }, [])
  // Orbital elements (TLE snapshot) — the satellite currency pipeline's
  // operator surface: status + manual refresh + the file-import escape hatch.
  const [tleStatus, setTleStatus] = useState<TleStatus | null>(null)
  const [tleFetching, setTleFetching] = useState(false)
  const [tleImporting, setTleImporting] = useState(false)
  const tleFileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    getTleStatus()
      .then(setTleStatus)
      .catch(() => {})
  }, [])
  // "Saved" must not linger forever (it read as a stale artifact) — fade it out.
  // QRZ connection test: a real STATUS round-trip (validates the Logbook API
  // key without inserting anything). idle | testing | the result line.
  const [qrzTest, setQrzTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>({ state: 'idle', msg: '' })
  // LoTW / eQSL / ClubLog Tests: each signs in and READS (never uploads), keyed by the
  // Connections row id. Same idle | testing | result shape as the QRZ Test above.
  const [svcTest, setSvcTest] = useState<
    Record<string, { state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>
  >({})
  const [n3fjpTest, setN3fjpTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>({ state: 'idle', msg: '' })
  useEffect(() => {
    if (status !== 'saved') return
    const id = window.setTimeout(() => setStatus('idle'), 2500)
    return () => window.clearTimeout(id)
  }, [status])
  const [connLog, setConnLog] = useState<ConnEvent[]>([])
  // NOT DONE, AND SAID WHERE "SAVED" IS SAID. A change is saved here at once, but its copy in the main file can be
  // refused seconds later (another window's newer change is kept, or the last radio): the station says so in the
  // Connections log alone, on another page. Its lines stand at the foot of every page until they are dismissed.
  const [, redraw] = useState(0)
  const notStored = connLog.filter((e) => e.connector === 'Settings' && e.level === 'error' && !dismissedLines.has(connLine(e)))
  // The same for a removal, an added radio, a restore or a reset that was refused outright; the pop-up is soon gone.
  const [refused, setRefused] = useState<string | null>(null)
  const orRefused = <T,>(act: () => Promise<T>, failed: string) =>
    withErrorToast(async () => {
      setRefused(null)
      try {
        return await act()
      } catch (e) {
        setRefused(failureText(failed, e))
        throw e
      }
    }, failed)
  // Each DX-cluster node's standing for Spot Sources. Live like the logs — a node connects or
  // fails while the operator watches — so it rides the same timer.
  const [clusterNodes, setClusterNodes] = useState<ClusterNodes | null>(null)
  // The assistance journal is the operator's EVIDENCE of what was running during an event, so
  // it is shown next to the switch rather than hidden in a file. Same poll as the conn log.
  const [assistLog, setAssistLog] = useState<AssistanceEvent[]>([])
  // The two LOGS are live and belong on a timer: they grow while the operator watches.
  useEffect(() => {
    let live = true
    const load = () => {
      // Refused while a stream watches this screen (its lines have carried keys): none is shown.
      getConnectionLog()
        .then((l) => live && setConnLog(l ?? []))
        .catch((e: unknown) => {
          if (live && (e as { code?: unknown } | null)?.code === AT_SHACK_ONLY) setConnLog([])
        })
      getClusterNodes().then((n) => live && setClusterNodes(n)).catch(() => {})
      getAssistanceJournal().then((l) => live && setAssistLog(l ?? [])).catch(() => {})
    }
    load()
    const id = window.setInterval(load, 5_000)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [])
  // ⚠️ CREDENTIAL STATUS IS NOT ON THAT TIMER, and must not go back on it (#154). Answering
  // "is a password stored?" opens an OS-keychain session PER CONNECTOR; doing it every 5 s
  // crashed gnome-keyring-daemon on Fedora 44 in a restart loop that lasted as long as the app
  // was open — the operator's journal caught it aborting in `service_method_open_session`.
  // The answer changes only when a secret is saved or cleared, and `api.ts` raises
  // CREDENTIALS_CHANGED when that happens, so this reads once and then only on real news.
  useEffect(() => {
    let live = true
    const pull = () => {
      getCredentialsStatus()
        .then((c) => {
          if (!live) return
          setCreds(c)
          // An answer that is no list is no answer.
          setCredsAt(Array.isArray(c) ? Date.now() : null)
        })
        .catch(() => {})
    }
    pull()
    window.addEventListener(CREDENTIALS_CHANGED, pull)
    return () => {
      live = false
      window.removeEventListener(CREDENTIALS_CHANGED, pull)
    }
  }, [])

  // ⭐ THE ROLE PREVIEW (§2.3). What role the SAVED settings would put this operator in,
  // and the exchange that role would transmit — computed by the backend with the same
  // constructor mode entry uses, never re-derived here, so the preview cannot reassure
  // an operator about a role they are not in.
  //
  // It follows SAVED settings, which is the honest semantics: it answers "what happens
  // if I start the contest now", and the answer changes when a save lands. Re-pulled on
  // every save for exactly that reason.
  const [savedTick, setSavedTick] = useState(0)
  const [rulesetPreview, setRulesetPreview] = useState<FdRulesetDto | null>(null)
  useEffect(() => {
    let live = true
    getFdRuleset()
      .then((r) => live && setRulesetPreview(r))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [savedTick])
  // The same facts for a contest picked in this form and not saved yet, asked only when the pick is
  // not the saved contest: what its exchange and log read decides which boxes Your station data
  // shows, and a pick must show its own before Save. Read-only: nothing is applied or written.
  const pickedEvent = (form?.fdEvent ?? '').trim() || 'arrlfd'
  const [pickFacts, setPickFacts] = useState<FdRulesetDto | null>(null)
  useEffect(() => {
    if (!rulesetPreview || rulesetPreview.event === pickedEvent) return
    let live = true
    previewFdRuleset({ fdEvent: pickedEvent })
      .then((r) => live && setPickFacts(r ?? null))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [rulesetPreview, pickedEvent])
  // LoTW/eQSL passwords are write-only (kept in the OS keychain, never read back),
  // so they live in local state — not in `form`/Settings.
  const [lotwPw, setLotwPw] = useState('')
  const [lotwSyncing, setLotwSyncing] = useState(false)
  const [eqslPw, setEqslPw] = useState('')
  const [eqslSyncing, setEqslSyncing] = useState(false)
  const [qrzPw, setQrzPw] = useState('')
  const [qrzKey, setQrzKey] = useState('')
  const [qrzSyncing, setQrzSyncing] = useState(false)
  const [hamqthPw, setHamqthPw] = useState('')
  // The on-disk callbook cache: how many calls it holds, and the call typed for "refresh this call".
  const [callbookCount, setCallbookCount] = useState<number | null>(null)
  const [refreshCall, setRefreshCall] = useState('')
  const [refreshingCall, setRefreshingCall] = useState(false)
  useEffect(() => {
    callbookCacheCount()
      .then((n) => setCallbookCount(typeof n === 'number' ? n : null))
      .catch(() => {})
  }, [])
  const [clublogPw, setClublogPw] = useState('')
  // The ClubLog key shows as •••• until Reveal at the station's own screen; any press or key that
  // comes through a stream masks it again.
  const [clublogKeyShown, setClublogKeyShown] = useState(false)
  useEffect(() => {
    if (!clublogKeyShown) return
    const hide = () => { if (isStreamInput()) setClublogKeyShown(false) }
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('keydown', hide, true)
    return () => {
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('keydown', hide, true)
    }
  }, [clublogKeyShown])
  // While a stream watches this screen the key is hidden and Reveal refused, and the station sends
  // none: each change reads the stored keys again (blank, with whether each is saved, while watched).
  const watched = useStreamWatched()
  const watchedSeen = useRef(watched)
  useEffect(() => {
    if (watched) setClublogKeyShown(false)
    // The Connections log goes too: the station does not send it while watched.
    if (watched) setConnLog([])
    if (watchedSeen.current === watched) return
    watchedSeen.current = watched
    let live = true
    void getSettings()
      .then((s) => {
        if (!live) return
        // ...and, while watched, the addresses those keys go to are the station's: the read names
        // them, and the form shows each read-only.
        const keys = {
          clublogApiKey: s.clublogApiKey,
          secretsSavedAtStation: s.secretsSavedAtStation,
          stationOnlySettings: s.stationOnlySettings,
        }
        takePage(keys)
        if (savedRef.current) savedRef.current = { ...savedRef.current, ...keys }
      })
      .catch(() => {})
    return () => { live = false }
  }, [watched])
  const [hrdlogCode, setHrdlogCodeField] = useState('')
  const [wrlKey, setWrlKeyField] = useState('')
  const [rbToken, setRbTokenField] = useState('')
  const [cloudlogKey, setCloudlogKeyField] = useState('')
  // #226: the Cloudlog/Wavelog station-location picker. The request carries the API KEY, so it
  // runs ONLY from the button's onClick below — never on mount, never on a timer. `null` means
  // "not asked"; an empty array means the instance answered with no locations.
  const [cloudlogStations, setCloudlogStations] = useState<CloudlogStation[] | null>(null)
  const [cloudlogStationsBusy, setCloudlogStationsBusy] = useState(false)
  const [cloudlogStationsError, setCloudlogStationsError] = useState<string | null>(null)
  // The location the station profile id names, as the instance last described it: the one the
  // operator picked, or the one already chosen when the answer includes it. Kept apart from the
  // list so the warning under the field outlives the list closing on a pick. Screen state only —
  // these are the instance's words, and nothing here is saved.
  const [cloudlogPicked, setCloudlogPicked] = useState<CloudlogStation | null>(null)
  // Where a deep link asked us to land. Resolved once per REQUEST (`targetSeq`), not merely per
  // `target` string, so a caller can pass prose ("Settings ▸ Radio ▸ Audio") or a bare section
  // id and get the same result, and a repeat of the same target still lands; an unresolvable
  // target leaves the default landing rather than doing nothing.
  const resolvedTarget = useMemo(() => (target ? resolveTarget(target) : null), [target, targetSeq])
  const [tab, pickTab] = useState<SettingsTab>(resolvedTarget?.tab ?? 'home')
  // "What I changed" stands in the place of the page: going to any page leaves it.
  const [changedOpen, setChangedOpen] = useState(false)
  const setTab = useCallback((to: SettingsTab) => {
    setChangedOpen(false)
    pickTab(to)
  }, [])
  // Super Check Partial and call history: what is held, read when the Contesting tab opens. The
  // station decides when the site is asked; this only reports, and "Update now" asks it to try.
  const [scpStatus, setScpStatus] = useState<ScpStatus | null>(null)
  const [scpBusy, setScpBusy] = useState(false)
  const [historyStatus, setHistoryStatus] = useState<CallHistoryStatus | null>(null)
  const [historyBusy, setHistoryBusy] = useState(false)
  const historyFileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (tab !== 'contesting') return
    let live = true
    getScpStatus().then((s) => live && setScpStatus(s)).catch(() => {})
    getCallHistoryStatus().then((s) => live && setHistoryStatus(s)).catch(() => {})
    return () => {
      live = false
    }
  }, [tab])
  useEffect(() => {
    if (tab !== 'contesting' || !form?.fdScoreboard) {
      setFdBoard(null)
      return
    }
    let live = true
    const read = () => {
      fdScoreboardStatus()
        .then((s) => {
          if (live) setFdBoard(s)
        })
        .catch(() => {})
    }
    read()
    const timer = window.setInterval(read, 3000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [tab, form?.fdScoreboard])
  // Windows Firewall for club sync (`features/clubFirewall.ts`): read with no administrator rights
  // when the Contesting tab opens on Windows and again after each save (the rules are for the
  // ports as saved), and handed back by each press. `undefined` = not read yet.
  const [clubFw, setClubFw] = useState<ClubFirewall | null | undefined>(undefined)
  const [clubFwBusy, setClubFwBusy] = useState(false)
  const [clubFwNote, setClubFwNote] = useState<string | null>(null)
  useEffect(() => {
    if (!IS_WINDOWS || tab !== 'contesting') return
    let live = true
    clubFirewallStatus()
      .then((s) => {
        if (live) setClubFw(s)
      })
      .catch(() => {
        if (live) setClubFw(null)
      })
    return () => {
      live = false
    }
  }, [tab, savedTick])
  // Same shape for the Connect LAN page's status row: only while its own tab is open
  // and the toggle is on, so a closed panel polls nothing.
  const [connectWeb, setConnectWeb] = useState<ConnectWebStatus | null>(null)
  useEffect(() => {
    if (tab !== 'remote' || !form?.connectWeb) {
      setConnectWeb(null)
      return
    }
    let live = true
    const read = () => {
      connectWebStatus()
        .then((s) => {
          if (live) setConnectWeb(s)
        })
        .catch(() => {})
    }
    read()
    const timer = window.setInterval(read, 3000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [tab, form?.connectWeb])
  // The section a deep link is pointing at, published to collapsed `SettingsGroup`s so one
  // containing the target opens itself — a target the operator still cannot see is not found.
  const [openTarget, setOpenTarget] = useState<string | null>(resolvedTarget?.section ?? null)
  // The experience answer's folding (`settings/experience.ts`): a section no first-hour operator
  // needs shows its heading only, for the two "new" answers. No answer, or Experienced: nothing
  // folds, the panel exactly as it always was. Show all unfolds the tab for this visit; a search
  // pick or deep link opens its own section, and every section it sits inside, whatever the fold.
  const [unfoldedTabs, setUnfoldedTabs] = useState<Set<string>>(() => new Set())
  // A section that shows its named groups (registry `groups`), or holds sections of its own (the
  // weak-signal modes), is drawn as those cards: its own box flows across the columns and each card
  // keeps to one (settings-frame.test.ts).
  const cards = (sectionId: string): { 'data-cards'?: 'true' } =>
    sectionById(sectionId)?.groups?.length || SETTINGS_SECTIONS.some((s) => s.parent === sectionId && !s.advanced)
      ? { 'data-cards': 'true' }
      : {}
  const fold = (sectionId: string): { 'data-folded'?: 'true' } =>
    startsFolded(sectionId, form?.experienceLevel) && !unfoldedTabs.has(tab) && !targetOpens(sectionId, openTarget)
      ? { 'data-folded': 'true' }
      : {}
  // The help text a search pick is about: opened and scrolled to (SettingsHelp.tsx). A new object for each pick.
  const [helpTarget, setHelpTarget] = useState<{ name: string } | null>(null)
  // The line a press on My station came for, by its control's `data-setting` where it has no help text to find.
  const [lineTarget, setLineTarget] = useState<{ setting?: string } | null>(null)
  // A press on My station goes as a search pick does: the page, the section, the line's help opened. The pressed card
  // goes with its page, so the keys follow to the line (below).
  const landFromHome = (to: Landing) => {
    const target = resolveTarget(to.where)
    if (!target) return
    setTab(target.tab)
    const at = target.group ?? target.section ?? null
    setOpenTarget(at)
    setLanding(at === null ? null : { at, whole: !to.help })
    setHelpTarget(to.help ? { name: to.help } : null)
    setLineTarget({ setting: to.setting })
  }
  // Where a link, a search or the section list has just landed: a disclosure and a service's one line open for it.
  const [landing, setLanding] = useState<Landed | null>(null)
  const always = useHelpAlways()
  const foldingTab =
    foldsSettings(form?.experienceLevel) &&
    !unfoldedTabs.has(tab) &&
    sectionsForTab(tab as SettingsTabId).some(
      (x) => startsFolded(x.id, form?.experienceLevel) && !targetOpens(x.id, openTarget),
    )
  // A later target (the operator clicks a second pointer while Settings is already open) must
  // move the panel, not be swallowed because the component is already mounted.
  useEffect(() => {
    if (!resolvedTarget) return
    setTab(resolvedTarget.tab)
    const at = resolvedTarget.group ?? resolvedTarget.section ?? null
    setOpenTarget(at)
    setLanding(at === null ? null : { at, whole: true })
    setHelpTarget(null)
  }, [resolvedTarget])
  /** A link inside Settings to one of its own sections, on whichever page the registry has it. */
  const goTo = (section: string) => {
    const at = resolveTarget(section)
    if (at) setTab(at.tab)
    setOpenTarget(section)
    setLanding({ at: section, whole: true })
    setHelpTarget(null)
  }
  // The cards' one scroller, which the section list reads and follows.
  const scrollRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  // The open tab is always in sight in its list (the list scrolls past its height at the smallest
  // sizes): a tab opened by a deep link, a search or the keys is brought into view.
  useEffect(() => {
    const btn = document.querySelector<HTMLElement>('.settings-tabs [role="tab"][aria-selected="true"]')
    const list = btn?.closest('.settings-tabs')
    if (!btn || !list) return
    // Only when it is out of the list's sight: nothing moves otherwise (the panel's other scrolls are
    // the deep link's, and a needless call here would be one more).
    const b = btn.getBoundingClientRect()
    const l = list.getBoundingClientRect()
    if (b.top < l.top || b.bottom > l.bottom) btn.scrollIntoView({ block: 'nearest' })
  }, [tab])
  // The status column: from lg, on the tabs with live read-outs (StatusSlot, SettingsStatus.tsx).
  const vc = useViewportClass()
  const statusOn = viewportAtLeast(vc, 'lg') && !changedOpen && (tab === 'radio' || tab === 'uploads')
  // Where the open page's sections are drawn (SettingsSection.tsx), and whether a component holding
  // these sections has any on the open page.
  const [slots, setSlots] = useState<HTMLElement | null>(null)
  const page = useMemo(() => ({ tab, slots }), [tab, slots])
  const shows = (...ids: string[]) => ids.some((id) => sectionById(id)?.tab === tab)
  const [statusEl, setStatusEl] = useState<HTMLElement | null>(null)
  // Which card opens each column, so that none is split over two (settings/cardColumns.ts).
  useSettledColumns(slots, `${tab} ${vc} ${always}`, form)
  // A named group's card carries its anchor (`settings-<group id>`), so a deep link, a search pick or
  // the section list lands on it as on a section. Stamped on every render, by the registry's order of
  // the section's groups, which registry.groups.test.tsx holds to the order the panel draws them.
  useLayoutEffect(() => {
    for (const s of sectionsForTab(tab as SettingsTabId)) {
      if (!s.groups?.length) continue
      const cards = document.querySelectorAll(`#settings-${s.id} > .settings-featgroup`)
      s.groups.forEach((g, i) => {
        const el = cards[i]
        if (el && el.id !== `settings-${g.id}`) el.id = `settings-${g.id}`
      })
    }
  }, [tab, form, slots])
  // Scroll AFTER the tab's JSX has mounted — only the active tab renders, so the anchor does not
  // exist until the tab switch has painted. Two frames: one for the tab body, one for a
  // disclosure that `SettingsGroup` opens in its own effect. Every request scrolls, a repeat of
  // the section already open included (`resolvedTarget` is new per request).
  useEffect(() => {
    if (!openTarget) return
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        // A help text found by search is what was asked for; where this station's settings do not draw it, its section is.
        const help = helpTarget && document.querySelector(`[data-help-name~="${helpTarget.name}"]`)
        const el = document.getElementById(`settings-${openTarget}`)
        const line = lineTarget?.setting ? el?.querySelector<HTMLElement>(`[data-setting="${lineTarget.setting}"]`) : null
        if (lineTarget) {
          const box = help?.closest('.settings-field') ?? el
          const control = line && !line.matches(':disabled') ? line : box?.querySelector<HTMLElement>('select:not(:disabled), input:not(:disabled), button:not(:disabled)')
          control?.focus({ preventScroll: true })
          setLineTarget(null)
        }
        if (line) {
          line.scrollIntoView({ block: 'center', behavior: 'smooth' })
          return
        }
        if (help) {
          help.scrollIntoView({ block: 'center', behavior: 'smooth' })
          return
        }
        // `block: 'start'` (not the usual 'nearest'): a deep link means "show me this section",
        // so it belongs at the top of the scroller, not merely on screen.
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      })
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [openTarget, tab, resolvedTarget, helpTarget, landing])
  // Which radio the Radio-tab form is currently EDITING — decoupled from which radio is operating
  // (activeRadioId). Editing a non-active radio writes just that profile (no live rig swap).
  const [editingRadioId, setEditingRadioId] = useState<number | undefined>(activeRadioId)
  // The Icom network connection's password: typed here and stored in the OS keychain at Set, never
  // kept in the form or read back. Only whether one is saved is ever asked (`icomLanPwSaved`; `null`
  // while not known).
  const [icomLanPw, setIcomLanPw] = useState('')
  const [icomLanPwSaved, setIcomLanPwSaved] = useState<boolean | null>(null)
  const icomLanRadioId = editingRadioId ?? form?.activeRadio
  const onIcomLan = form?.rigConn === 'icomlan'
  useEffect(() => {
    if (icomLanPw && ![...pressedRef.current].some((p) => p.secret === icomLanPw)) sayNotSent([t('settings.rigControl.icomLan.password.label')])
    setIcomLanPw('')
    if (!onIcomLan || icomLanRadioId == null) {
      setIcomLanPwSaved(null)
      return
    }
    let live = true
    icomLanPasswordSaved(icomLanRadioId)
      .then((saved) => live && setIcomLanPwSaved(saved))
      .catch(() => live && setIcomLanPwSaved(null))
    return () => {
      live = false
    }
  }, [onIcomLan, icomLanRadioId])
  // Find TCI server (the TCI connection): whether a search runs, and the status line under its
  // button. A line about one radio's address is cleared when the form moves to another radio or
  // off the TCI connection, so it never describes a server this form is not pointed at.
  const [tciFinding, setTciFinding] = useState(false)
  const [tciFindNote, setTciFindNote] = useState('')
  const onTci = form?.rigConn === 'tci'
  // #582: Audio over TCI is on (it ships on): the Audio section says the sound cards are not in use.
  // Only when the engine would really open TCI — the backend's `tci_reachable`: a model that is not
  // 0 (None / VOX), a host, and a port. Without one of them the sound cards ARE in use. A missing
  // host or port is the backend's serde default (a host and a port), so only a blank or 0 hides it.
  const tciAudioOn =
    onTci &&
    form?.rigModel !== 0 &&
    (form?.tciHost ?? '127.0.0.1').trim() !== '' &&
    form?.tciPort !== 0 &&
    (form?.tciAudio ?? true)
  // The scope source as the backend reads it (`ScopeSource::from_setting`): any word but
  // `sdrconnect` is the radio's own.
  const scopeFromSdrconnect = (form?.scopeSource ?? '').trim().toLowerCase() === 'sdrconnect'
  useEffect(() => {
    setTciFindNote('')
  }, [onTci, editingRadioId])
  // In-progress MHz text for the override row being edited — committed only when
  // it parses as a positive number, so a half-typed "14." never corrupts the form.
  const [mhzDraft, setMhzDraft] = useState<{ idx: number; text: string } | null>(null)
  // The routing "test" probe: which (band, mode) the operator asked about, and the radio name the
  // backend resolved it to. `null` result = not asked yet / the probe failed.
  const [routeTest, setRouteTest] = useState<{ band: string; mode: RouteMode }>({
    band: '2m',
    mode: 'fm',
  })
  const [routeTestResult, setRouteTestResult] = useState<string | null>(null)

  // Dual-radio: if the active radio changes underneath us (the operator used the always-visible
  // TopBar switcher pills while Settings is open), the flat Rig/CAT form now describes the WRONG
  // radio. Reload the form from the live settings so a Save can't fold edits into — or command —
  // the wrong rig. Skip the first observation (the mount effect already loads the form).
  // "My station" profiles: the same for a profile switched underneath the form (the top bar's
  // picker, a POTA Start or Stop). The Station tab's call, grid, state and power now describe the
  // profile the station LEFT, and a Save from it would edit nothing (a form on another profile
  // saves none of the four). They are read again from the station, with the list and the active
  // id, so the tab shows the profile the station is on; the rest of the form stays as it is.
  const lastStationProfileRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (activeStationProfile == null) return
    if (lastStationProfileRef.current === undefined) {
      lastStationProfileRef.current = activeStationProfile
      return
    }
    if (lastStationProfileRef.current === activeStationProfile) return
    lastStationProfileRef.current = activeStationProfile
    void refreshStationFields()
  }, [activeStationProfile])
  const lastActiveRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (activeRadioId == null) return
    if (lastActiveRef.current === undefined) {
      lastActiveRef.current = activeRadioId
      return
    }
    if (lastActiveRef.current === activeRadioId) return
    lastActiveRef.current = activeRadioId
    void saving
      .settled(getSettings)
      .then((s) => loadPage(s, activeRadioId)) // form now mirrors the (new) active radio
      .catch(() => {})
  }, [activeRadioId])
  // Undo puts a value back in the radio on the page: with another radio there, by Edit or by a switch, one of a radio's
  // own is no longer offered. It would go to the wrong radio. Before the page is drawn, so it is never offered once.
  useLayoutEffect(() => {
    if (saving.last && saving.last.radio !== null) saving.clearLast()
  }, [editingRadioId])

  useEffect(() => {
    let mounted = true
    setStatus('loading')
    getSettings()
      .then((s) => {
        if (mounted) {
          setForm(withValidLowTone(s))
          dirtyRef.current = false
      savedRef.current = s
          driveLeftRef.current = null
          setOsnHeardChoice(null)
          setOsnFiguresChoice(null)
          setStatus('idle')
        }
      })
      .catch(() => mounted && setStatus('idle'))
    getRigModels()
      .then((m) => mounted && setRigModels(m))
      .catch(() => {})
    // The backend's own "needs no serial port" rule, fetched once. On failure it stays empty and
    // the pre-save port check declines to block — see checkRigForm.
    getPortlessRigModels()
      .then((m) => mounted && Array.isArray(m) && setPortlessRigModels(m))
      .catch(() => {})
    // The backend's "CAT CW keying is unproven on this model" rule, fetched once. On failure it
    // stays empty and no caution is shown — a rule that cannot be read must not warn an operator
    // off a keyer that works for him.
    getCatCwUnprovenRigModels()
      .then((m) => mounted && Array.isArray(m) && setCatCwUnprovenModels(m))
      .catch(() => {})
    // The backend's "this rig model's Hamlib cannot send Morse" rule, fetched once, the same way.
    getCatCwNoMorseRigModels()
      .then((m) => mounted && Array.isArray(m) && setCatCwNoMorseModels(m))
      .catch(() => {})
    // The backend's "this radio's CAT PTT can choose MIC or DATA" rule (#381), fetched once. On
    // failure it stays empty and the choice is not offered: the radio keys as it always has.
    getPttMicDataRigModels()
      .then((m) => mounted && Array.isArray(m) && setPttMicDataModels(m))
      .catch(() => {})
    getSerialPortsDetailed()
      .then((infos) => mounted && applyPorts(infos))
      .catch(() => {})
    getBandPlan()
      .then((b) => mounted && setBandPlan(b))
      .catch(() => {})
    getAudioDevices()
      .then((d) => mounted && applyAudio(d))
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])

  const refreshPorts = () => {
    setPortsLoading(true)
    getSerialPortsDetailed()
      .then(applyPorts)
      .catch(() => {})
      .finally(() => setPortsLoading(false))
  }

  const refreshAudio = () => {
    setAudioLoading(true)
    getAudioDevices()
      .then(applyAudio)
      .catch(() => {})
      .finally(() => setAudioLoading(false))
  }

  const updateNum = (key: FieldKey, value: number) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  // True while the form edits a radio that is NOT the one in use. Its RX Gain and Drive then edit
  // the form only, and Save stores them on that radio: `set_rx_gain` / `set_tx_level` take no radio,
  // so applying them live would change the radio in use. Keyed on the LIVE active radio, as the
  // satellite VFO map's guard is, because that is the radio the two verbs act on.
  const editingOtherRadio = editingRadioId != null && editingRadioId !== (activeRadioId ?? form?.activeRadio)
  // Which radio the per-radio fields belong to while another radio than the operating one is edited: over its connection
  // and sound, and at the top of every other page that holds some of them (the amplifier, the rotator, the rigctld port,
  // the computer's microphone).
  const editingNote =
    form && editingRadioId != null && editingRadioId !== form.activeRadio ? (
      <p className="settings-note radio-editing-note">
        <T
          k="settings.radios.editingNote"
          tags={{ b: <strong /> }}
          vals={{
            name:
              form.radios?.find((r) => r.id === editingRadioId)?.name ??
              t('settings.radios.anotherRadio'),
          }}
        />
      </p>
    ) : null
  // The radio the page shows: the one in use until another is picked.
  const pickedId = editingRadioId ?? form?.activeRadio
  const pickedRef = useRef(pickedId)
  pickedRef.current = pickedId
  const pickedRadioName = form?.radios?.find((r) => r.id === pickedId)?.name ?? t('settings.radios.selectedRadio')
  const usedRadioName = form?.radios?.find((r) => r.id === form.activeRadio)?.name ?? ''
  // Whose settings a card holds, beside its heading: the picked radio's. Nothing with one radio.
  const whose = () =>
    (form?.radios?.length ?? 1) < 2 ? null : (
      <span className="settings-whose" data-in-use={!editingOtherRadio}>
        {editingOtherRadio
          ? t('settings.radios.whose.notInUse', { name: pickedRadioName })
          : t('settings.radios.whose.inUse', { name: pickedRadioName })}
      </span>
    )
  // …and the hint both sliders show then, in place of their own: those call Drive the cockpit
  // Drive slider's twin and say the RX Level meter answers RX Gain, which holds for the radio in use only.
  const otherRadioLevelHint = (
    <T
      k="settings.audio.multiRadio.levelHint"
      tags={{ b: <strong /> }}
      vals={{
        radio:
          form?.radios?.find((r) => r.id === editingRadioId)?.name ??
          t('settings.audio.multiRadio.selectedRadio'),
      }}
    />
  )

  // Apply RX capture gain to the LIVE audio stream (not just the form). Called on
  // release — `set_rx_gain` persists + returns a snapshot, so we commit once the
  // operator lets go of the slider rather than on every drag tick (which would
  // disk-thrash). The RX Level meter then responds within a poll, so the control
  // visibly "works" instead of appearing dead until a full Save.
  const applyRxGainLive = (value: number) => {
    if (editingOtherRadio) return
    void setRxGain(value).catch(() => pushToast(t('settings.audio.rxGain.failed'), 'error'))
  }

  // Apply the TX drive to the LIVE radio, the SAME value as the cockpit "Drive" slider —
  // set_tx_level persists + updates the snapshot, so the cockpit reflects it immediately.
  // Throttled to ~16 Hz while dragging (not gated entirely on release): set_tx_level writes
  // the whole settings.json to disk on every call, so applying on every onChange tick would
  // trade release-only jank for disk-thrash on every drag pixel. `force` (pointerUp/keyUp)
  // bypasses the throttle window so the final settled value is never silently dropped by it.
  const txLevelThrottleRef = useRef(0)
  // Where this form's slider left the Drive of the radio in use, and the form's name for the station
  // (`settings/driveEdit.ts`): null until it moves after a load or a Save. `persistRadioForm` tells the
  // station at the Save; whether that lowered the Drive is the station's to say, not this form's, which
  // shows the level of the last report.
  const driveLeftRef = useRef<{ form: string; level: number } | null>(null)
  const applyTxLevelLive = (value: number, force = false) => {
    if (editingOtherRadio) return
    const now = Date.now()
    if (!force && now - txLevelThrottleRef.current < 60) return
    txLevelThrottleRef.current = now
    const form = driveLeftRef.current?.form
    const sent = form ? asDriveForm(form, () => setTxLevel(value)) : setTxLevel(value)
    void sent.catch(() => pushToast(t('settings.audio.txPower.failed'), 'error'))
  }

  // Keep the Drive slider in step with the cockpit "Drive" control — both are the SAME value
  // (radio.txLevel). When the cockpit changes it, mirror the live value into the form so the slider
  // tracks it (previously the form was a stale copy, so cockpit→Settings never showed). setForm
  // directly (not updateNum) so this live-sync never spuriously marks the form dirty.
  // Not while the form edits another radio: the live value is the drive of the radio in use, and
  // mirrored into another radio's form it was saved as that radio's drive.
  useEffect(() => {
    if (editingOtherRadio) return
    const live = radio?.txLevel
    if (live == null) return
    setForm((prev) => (prev && Math.abs(prev.txLevel - live) > 1e-6 ? { ...prev, txLevel: live } : prev))
  }, [radio?.txLevel])

  // Tracks unsaved flat-form edits, so switching the active radio (which reloads the form) can warn
  // before discarding them. A ref (not state) — read synchronously in the switch handler, no re-render.
  const dirtyRef = useRef(false)
  const saveDueRef = useRef<(press: Press) => Promise<SaveAnswer>>(async () => 'held')
  /**
   * The last SAVED settings — what the form looked like when it last matched disk.
   *
   * ⚠️ A VALIDATION THAT FIRES ON STATE REFUSES EVERY SAVE FOREVER. The position-name rule
   * below must ask "is this save turning club sync ON, or clearing a name that was there?",
   * not "is the name blank right now?" — because `fd_position_name` ships empty, with no
   * migration and no wizard step that fills it, so an existing club host who never typed one
   * would have had EVERY save refused: change an audio device at 02:00 mid-event, get bounced
   * to a tab you were not on, and your fix is not saved. Kept in step with `dirtyRef`, which
   * already marks precisely the moments the form equals what is stored.
   */
  const savedRef = useRef<Settings | null>(null)
  /** The RX Gain slider: the button under the receive level goes to it. */
  const rxGainRef = useRef<HTMLInputElement>(null)
  /** The station's settings as the save under way found them, and what that save replaced (Undo). */
  const liveRef = useRef<Settings | null>(null)
  // An Undo on its way to the station, asked once more by the very read its write is made from. True: it may be written.
  const undoingRef = useRef<{ keys: string[]; stands: (now: Record<string, unknown>, live?: Settings) => boolean } | null>(null)
  const undoRefusedRef = useRef(async () => {})
  const stoodRef = useRef<Pick<Saved, 'undo' | 'radio'> | null>(null)
  // ⭐ THE EVENT CARD'S OWN STATE, none of it stored. `contestView`: "Contest" was chosen on the Event
  // switch while a Field Day is still the pick, so the card asks for a contest and the pick stays
  // what it was until a row is chosen. The list's dates are the loaded rules data's (no network).
  const [contestView, setContestView] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [eventWindows, setEventWindows] = useState<ContestWindow[] | null>(null)
  useEffect(() => {
    let live = true
    contestWindows()
      .then((w) => live && setEventWindows(Array.isArray(w) ? w : []))
      .catch(() => live && setEventWindows([]))
    return () => {
      live = false
    }
  }, [])
  // ⭐ WHILE A CONTEST RUNS, THE PICK IS THE RUNNING CONTEST. One started elsewhere after this form
  // loaded (the Contest screen, another window) is the station's pick now: a form that had not
  // changed the pick takes it, form and baseline both, so the card shows what runs and a Save sends
  // no pick. A pick this form holds UNSAVED is left alone: the card says so and offers to keep the
  // running contest, and Save refuses to switch (`handleSubmit`).
  const runningEvent = fieldDay ? fieldDay.event || 'arrlfd' : null
  useEffect(() => {
    const saved = savedRef.current
    if (!runningEvent || !form || !saved) return
    const pick = (v: string | undefined) => (v ?? '').trim() || 'arrlfd'
    if (pick(form.fdEvent) !== pick(saved.fdEvent) || pick(form.fdEvent) === runningEvent) return
    savedRef.current = { ...saved, fdEvent: runningEvent }
    setForm((prev) => (prev ? { ...prev, fdEvent: runningEvent } : prev))
  }, [runningEvent, form])
  // The contest-over checklist, while a Save that turns Contest mode off waits for its answer — or
  // while Stop contest… does (`overVia`), whose Turn off is its own save of the mode alone.
  const [overOffer, setOverOffer] = useState<ContestOverOffer | null>(null)
  const [overVia, setOverVia] = useState<'save' | 'stop'>('save')
  // The contest setup (ContestSetupWizard.tsx), opened by Start contest…, or by Edit… on one of the
  // operator's own contests (`setupEdit`, its id), which opens it on the builder.
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupEdit, setSetupEdit] = useState<string | undefined>(undefined)
  // The operator's own contests, for the picker, and a line saying what Export or Delete did.
  // Read for the subscription: the picked contest's name (`contestName`) is the operator's own once
  // their contests have loaded, and when one is renamed.
  useCustomContests()
  const [ownNote, setOwnNote] = useState<{ text: string; bad?: boolean } | null>(null)
  useEffect(() => {
    void reloadCustomContests()
  }, [])
  /** Marks the position-name box when a save is refused for it — the callsign refusal has
   *  always marked ITS field, and a refusal that routes you to a tab without saying which box
   *  is the problem is only half an answer. Cleared as soon as the operator types. */
  const [posNameInvalid, setPosNameInvalid] = useState(false)
  const markDirty = () => {
    dirtyRef.current = true
    setStatus('idle')
    setError(null)
  }

  const update = (key: FieldKey, raw: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      if (NUMERIC_KEYS.includes(key)) {
        const num = raw === '' ? 0 : Number(raw)
        return { ...prev, [key]: Number.isNaN(num) ? (prev[key] as number) : num }
      }
      // Set by hand: no longer a memory's, whose shift ends with its band.
      if (key === 'rptrShift') return { ...prev, rptrShift: raw, rptrMemoryMhz: 0 }
      return { ...prev, [key]: raw }
    })
  }

  const updateBool = (key: FieldKey, value: boolean) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  // Fetch the ~340-entity table the first time the operator types into the filter.
  useEffect(() => {
    if (alertEntityFilter.trim() === '' || dxccEntityNames.length > 0) return
    let live = true
    void getDxccEntityNames()
      .then((names) => live && setDxccEntityNames(names))
      .catch(() => {}) // older core: the filter simply offers nothing, and says so below
    return () => {
      live = false
    }
  }, [alertEntityFilter, dxccEntityNames.length])
  /** Entities matching the filter, minus the ones already chosen. Capped: a one-letter filter
   *  matches most of the table, and a 300-row listbox is not a picker. */
  const alertEntityMatches = useMemo(() => {
    const q = alertEntityFilter.trim().toUpperCase()
    if (!q) return []
    const chosen = new Set(form?.alertEntities ?? [])
    return dxccEntityNames.filter((n) => !chosen.has(n) && n.toUpperCase().includes(q)).slice(0, 40)
  }, [alertEntityFilter, dxccEntityNames, form?.alertEntities])

  // The DX-cluster node list (SSB/phone aggregator). Functional update so rapid edits
  // (add/remove/edit a row) never race on a stale `form` capture.
  const mutateClusterHosts = (fn: (hosts: string[]) => string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, clusterHosts: fn(prev.clusterHosts ?? []) } : prev))
  }

  // Optional numeric fields ('' = null = feature off) — `update` coerces '' to 0,
  // which would silently mean "cap at 0" instead of "no cap".
  const updateNullableNum = (key: FieldKey, raw: string, min: number) => {
    markDirty()
    const v = raw === '' ? null : Math.max(min, Number(raw))
    setForm((prev) =>
      prev ? { ...prev, [key]: Number.isNaN(v as number) ? null : v } : prev,
    )
  }

  // --- CW macro profiles (named F-key sets; the active one drives the cockpit) ---
  // The backend migrates the legacy flat `cw` list into a "Default" profile on load, so
  // `cwProfiles` always has at least one entry. The macro grid below edits the ACTIVE
  // profile's macros; an empty macro list means the cockpit's built-in F1–F8 defaults.
  const cwProfiles = form?.macros.cwProfiles ?? []
  const activeCwIdx = form?.macros.activeCwProfile ?? 0
  const activeCwMacros = cwProfiles[activeCwIdx]?.macros ?? []

  // --- How many macro keys each keyboard mode's dock shows: 8 (not written), 12 or 16 ---
  type MacroCountField = 'cwMacroCount' | 'rttyMacroCount' | 'pskMacroCount'
  const setMacroCount = (field: MacroCountField, count: MacroCount) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const { [field]: _was, ...macros } = prev.macros
      return { ...prev, macros: count === 8 ? macros : { ...macros, [field]: count } }
    })
  }
  /** The Macro keys choice for one mode. Fewer keys hides the rest; nothing they hold is deleted. */
  const macroCountField = (field: MacroCountField) =>
    form && (
      <SettingsField>
        <span className="settings-label">{t('settings.macroCount.label')}</span>
        <select
          disabled={locked('macros')}
          className="settings-input"
          value={macroCount(form.macros[field])}
          onChange={(e) => setMacroCount(field, macroCount(Number(e.target.value)))}
        >
          {MACRO_COUNTS.map((n) => (
            <option key={n} value={n}>
              {t('settings.macroCount.option', { count: n })}
            </option>
          ))}
        </select>
        <Help k="settings.macroCount.hint" />
      </SettingsField>
    )

  // --- Enter Sends Message: each set's own mapping of its keys to ESM's steps ---
  // A mapping describes its set, so it is saved WITH the set: on the active CW profile, per
  // RTTY set id, and one for the voice keyer. Nothing mapped = no key at all, so a set nobody
  // mapped saves exactly as it did before ESM existed. The RTTY cockpit's own save
  // (`setRttyMacros`) writes its sets and leaves this mapping alone; a Save here writes it.
  const [esmRttySet, setEsmRttySet] = useState<MacroSetId>('contest')

  /** WSJT-X Split Operation (none | rig | fakeit). */
  const setSplitMode = (m: NonNullable<Settings['splitMode']>) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, splitMode: m } : prev))
  }

  // Resolve a model's friendly name from whichever list(s) are loaded; an unrecognized
  // number (e.g. typed directly) still commits — Hamlib may support it even unnamed here.
  const findRigModelName = (modelNum: number): string =>
    rigModels.find((m) => m[0] === modelNum)?.[1] ?? allRigModels.find((m) => m[0] === modelNum)?.[1] ?? ''

  // Which baud a rig pick may impose — and, more to the point, when it may NOT. The rates,
  // the rule and why it is a rule live at `RIG_FIXED_BAUD` / `baudForRig` (module scope).
  const selectRig = (modelNum: number) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const baud = baudForRig(modelNum, prev.baud)
      return { ...prev, rigModel: modelNum, rigModelName: findRigModelName(modelNum), ...(baud ? { baud } : {}) }
    })
  }

  // The Connection choice. TCI stores its own model number (`TCI_RIG_MODEL`): the SDR program
  // drives whatever radio it runs, so there is no model to pick, and the picker is not shown. Leaving
  // TCI takes that number back off, to "— None —", because the rigctld Nexus ships cannot load it: a
  // Serial or Network radio left on it could never connect, so the model is asked for again.
  const selectConn = (conn: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      if (conn === 'tci') {
        return { ...prev, rigConn: conn, rigModel: TCI_RIG_MODEL, rigModelName: TCI_RIG_MODEL_NAME }
      }
      if (prev.rigModel === TCI_RIG_MODEL) return { ...prev, rigConn: conn, rigModel: 0, rigModelName: '' }
      return { ...prev, rigConn: conn }
    })
  }

  // The TCI program, as `tci_dialect` stores it. Naming a program fills in the port it comes set to
  // (`tciPortForDialect`), over another program's port only.
  const selectTciDialect = (dialect: string) => {
    markDirty()
    setForm((prev) =>
      prev
        ? { ...prev, tciDialect: dialect, tciPort: tciPortForDialect(prev.tciPort ?? TCI_DEFAULT_PORT, dialect) }
        : prev,
    )
  }

  // Find TCI server: the address in the form, its port first and then the ports the programs come
  // set to. A server found on another port fills that port in, as Detect's "Use this" fills a found
  // radio in; the operator saves it.
  const onFindTci = () => {
    if (!form) return
    const host = (form.tciHost ?? '').trim() || TCI_DEFAULT_HOST
    const port = form.tciPort ?? TCI_DEFAULT_PORT
    setTciFinding(true)
    setTciFindNote(t('settings.rigControl.tci.find.searching', { host }))
    tciProbe(host, port)
      .then((r) => {
        const moved = r.found != null && r.found.port !== port
        if (r.found && moved) updateNum('tciPort', r.found.port)
        setTciFindNote(tciProbeMessage(r, moved))
      })
      .catch((e) =>
        setTciFindNote(
          t('settings.rigControl.tci.find.failed', { error: e instanceof Error ? e.message : String(e) }),
        ),
      )
      .finally(() => setTciFinding(false))
  }

  // --- Dual-radio roster (P2). These are LIVE verbs: they persist immediately and return a fresh
  // snapshot. We then re-pull the full settings and merge ONLY the radios[]/active/peg fields back
  // into the form, so the roster reflects the change without discarding unsaved flat-form edits.
  // The radio setup ("Set up radios…"): opened on the stored settings, read fresh, so it compares
  // against what is saved and never against this form's unsaved edits.
  const [radioSetup, setRadioSetup] = useState<Settings | null>(null)
  const openRadioSetup = () => {
    void withErrorToast(() => getSettings(), t('radioSetup.load.failed')).then((s) => s && setRadioSetup(s))
  }
  // The form's rig fields now describe radio `r`, and so does the baseline a Save is diffed against:
  // only what the operator then changes is that radio's edit (`persistRadioForm`).
  const showRadio = (r: Partial<RadioProfilePatch>) => {
    // One of its own that the radio does not state is cleared, never left as the radio shown before had it.
    const fields = { ...radioPatch(r), ...Object.fromEntries(OWN_FIELDS.map((k) => [k, r[k]])) }
    takePage(fields)
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...fields }
    driveLeftRef.current = null
  }
  // After the radio setup's Finish: each field of the radio on the form that the form has NOT changed
  // takes the value the station holds now, in the form and its baseline, so the form shows a sound
  // card or keying method the setup set. A field the operator has changed here keeps the edit.
  const adoptStoredRadioFields = () => {
    const id = editingRadioId
    void getSettings().then((s) => {
      const stored = s.radios?.find((r) => r.id === (id ?? s.activeRadio))
      const was = savedRef.current
      if (!stored || !was) return
      const now = { ...radioPatch(stored), ...ownFields(stored) } as unknown as Record<string, unknown>
      const base = was as unknown as Record<string, unknown>
      setForm((prev) => {
        if (!prev) return prev
        const shown = prev as unknown as Record<string, unknown>
        const fresh: Record<string, unknown> = {}
        for (const key of RADIO_FIELDS) {
          if (key in now && JSON.stringify(shown[key]) === JSON.stringify(base[key])) fresh[key] = now[key]
        }
        savedRef.current = { ...was, ...fresh }
        return { ...prev, ...fresh }
      })
    })
  }
  // A list the station is sent whole (a radio's bands, the rules) is made from the one on the page, so a press shows
  // there at once and the next one builds on it. They are sent in the order pressed, and the page reads the station
  // back once the last is answered: refused or not, it then shows what stands.
  const listsRef = useRef<{ turn: Promise<unknown>; going: number }>({ turn: Promise.resolve(), going: 0 })
  const sendList = (list: Partial<Settings>, send: () => Promise<AppSnapshot>, failed: string) => {
    const lists = listsRef.current
    if (formRef.current) formRef.current = { ...formRef.current, ...list }
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...list }
    setForm((prev) => (prev ? { ...prev, ...list } : prev))
    lists.going += 1
    lists.turn = lists.turn.then(() => withErrorToast(send, failed)).then(() => {
      lists.going -= 1
      reloadRadios()
    })
  }
  const reloadRadios = () => {
    void getSettings().then((s) => {
      // Read before a list pressed since was taken: its own answer reads again.
      if (listsRef.current.going > 0) return
      if (savedRef.current) savedRef.current = { ...savedRef.current, radios: s.radios, routingRules: s.routingRules }
      setForm((prev) =>
        prev
          ? {
              ...prev,
              radios: s.radios,
              activeRadio: s.activeRadio,
              radioPegged: s.radioPegged,
              // The routing table is live state too (own verbs, restored across a stale-form Save),
              // so it must come back from the backend here rather than from the form.
              routingRules: s.routingRules,
              defaultRadio: s.defaultRadio,
            }
          : s,
      )
      onSaved?.()
    })
  }
  /** True once the new radio is the one on the form. */
  const handleAddRadio = async (): Promise<boolean> => {
    // Selecting the new radio for editing (below) replaces what the rig form holds, so unsaved
    // edits get the same confirm as Edit gives them.
    await saving.settle()
    if (
      waitingKeys().length > 0 &&
      !(await confirmDialog({
        title: t('settings.radios.edit.confirm.title'),
        body: t('settings.radios.edit.confirm.body'),
        confirmLabel: t('settings.radios.edit.confirm.action'),
        danger: true,
      }))
    ) {
      return false
    }
    agree()
    // Adding does not switch the station onto the new radio -- see Engine::add_radio. Select it
    // for EDITING instead, so the operator lands on the profile they just made and can configure
    // it, while the rig they are actually operating keeps running.
    return orRefused(() => addRadio(), t('settings.radios.add.failed')).then(async (s) => {
      if (!s) {
        agreedRef.current.clear()
        return false
      }
      reloadRadios()
      const fresh = await saving.settled(getSettings)
      const added = fresh.radios?.[fresh.radios.length - 1]
      if (!added) return false
      // …with ITS config in the form, as Edit loads one. Selected without it, the form still held
      // the radio it was editing before, and the first Save copied that radio's port, baud and
      // sound card onto the new one (two Yaesus on a Mac, 2026-10-14).
      showRadio(added)
      setEditingRadioId(added.id)
      dirtyRef.current = false
      return true
    })
  }
  const handleRemoveRadio = async (id: number) => {
    // Destructive + immediate + unrecoverable (drops the radio's CAT/audio config, its unique
    // rigctld port, and band coverage) — confirm before removing.
    const r = form?.radios?.find((p) => p.id === id)
    if (
      !(await confirmDialog({
        title: t('settings.radios.remove.confirm.title', {
          name: r?.name ?? t('settings.radios.thisRadio'),
        }),
        body: t('settings.radios.remove.confirm.body'),
        confirmLabel: t('settings.radios.remove.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    void orRefused(() => removeRadio(id), t('settings.radios.remove.failed')).then(async (s) => {
      if (!s) return
      // …and its fields with it. Handed to the operating radio still holding the deleted radio's
      // port, baud and sound card, the form's next Save folded them into the operating radio.
      if (editingRadioId === id) {
        const fresh = await saving.settled(getSettings)
        // What waited was the removed radio's, and went with it.
        agree(RADIO_FIELDS)
        const operating = fresh.radios?.find((p) => p.id === (activeRadioId ?? fresh.activeRadio))
        if (operating) showRadio(operating)
        dirtyRef.current = false
      }
      // If the deleted radio was the one the rig form is editing, retarget the form: a
      // dangling editingRadioId routes every later Save through update_radio_profile(<gone
      // id>), which no-ops on a missing id — so station-wide edits (callsign, credentials)
      // silently stop persisting with no error.
      setEditingRadioId((cur) => (cur === id ? activeRadioId : cur))
      reloadRadios()
    })
  }
  const handleRenameRadio = (id: number, name: string) => {
    void withErrorToast(() => renameRadio(id, name), t('settings.radios.rename.failed')).then((s) => s && reloadRadios())
  }
  const handleRadioEnabled = (id: number, enabled: boolean) => {
    void withErrorToast(() => setRadioEnabled(id, enabled), t('settings.radios.enabled.failed')).then(
      (s) => s && reloadRadios(),
    )
  }
  const handleToggleRadioBand = (id: number, band: string) => {
    const radios = formRef.current?.radios ?? []
    const radio = radios.find((r) => r.id === id)
    if (!radio) return
    const bands = radio.bands.includes(band)
      ? radio.bands.filter((b) => b !== band)
      : [...radio.bands, band]
    sendList(
      { radios: radios.map((r) => (r.id === id ? { ...r, bands } : r)) },
      () => setRadioBands(id, bands),
      t('settings.radios.bands.failed'),
    )
  }
  // --- Band+mode routing rules. Live verbs like the roster above: each edit persists immediately
  // and re-pulls, so the rules survive a later stale-form Save (and an edit made while the rig form
  // is pointed at a non-active radio, where Save goes through update_radio_profile and drops the
  // form entirely).
  const mutateRules = (next: RoutingRule[]) => {
    sendList({ routingRules: next }, () => setRoutingRules(next), t('settings.routing.rules.failed'))
  }
  // --- Start at sign-in. The same ONE-WRITER shape as the beta channel above, with one
  // difference: the switch moves only after the backend answers, because the backend changes
  // the operating system's login entry FIRST and persists the choice only if that worked. An
  // optimistic flip would show "on" on a computer that refused, which is exactly the lie the
  // unsupported-platform message exists to prevent.
  const [launchAtLoginError, setLaunchAtLoginError] = useState<string | null>(null)
  // A computer driving a station has a "This computer" section, for its headset.
  const driving = useDriving()
  // --- Joining a club event that Find club events found: on the click. The click used to fill in
  // Join event at and nothing more, so nothing joined until Save, and on two laptops at a rehearsal
  // it looked dead. It saves the join address alone over the settings the backend holds now,
  // through the patch seam the Contest screen's switch saves through, so this form's other edits
  // are neither saved nor lost. Save's position-name rule holds for it, asked of what is saved: a
  // name typed here and not saved is not the one the host would be told. Where the join then stands
  // shows under the list, from the station's snapshot. While this laptop hosts, the backend ignores
  // a join address (`Engine::fd_sync_targets`), so the list's buttons are disabled (`hostingHere`).
  const [fdJoinNote, setFdJoinNote] = useState<string | null>(null)
  // The line a joining click starts is brought into view once, when it shows ('nearest', so a line
  // already on screen moves nothing): with the list at the panel's bottom edge it would otherwise
  // land just out of sight, and the click would look dead again. Later lines never scroll.
  const revealJoinLine = useRef(false)
  const joinLineRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    if (!revealJoinLine.current || !joinLineRef.current) return
    revealJoinLine.current = false
    joinLineRef.current.scrollIntoView?.({ block: 'nearest' })
  }, [clubLink])
  // A join a click saved, for a contest club sync refuses: the station runs no club link then
  // (`Engine::fd_club_link`), so no line comes under the list, and the section's refusal sentence
  // comes there instead (`joinRefusalHere`). Counted, so each such click brings it into view as it
  // would the line, and spends that reveal.
  const [fdJoinsSaved, setFdJoinsSaved] = useState(0)
  const joinRefusalRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    if (!revealJoinLine.current || !joinRefusalRef.current) return
    revealJoinLine.current = false
    joinRefusalRef.current.scrollIntoView?.({ block: 'nearest' })
  }, [fdJoinsSaved])
  const handleAddRule = () => {
    const first = formRef.current?.radios?.[0]?.id ?? 0
    mutateRules([...(formRef.current?.routingRules ?? []), { bands: [], mode: null, radio: first }])
  }
  const handleRemoveRule = (i: number) => {
    mutateRules((formRef.current?.routingRules ?? []).filter((_, n) => n !== i))
  }
  const handlePatchRule = (i: number, patch: Partial<RoutingRule>) => {
    mutateRules((formRef.current?.routingRules ?? []).map((r, n) => (n === i ? { ...r, ...patch } : r)))
  }
  const handleToggleRuleBand = (i: number, band: string) => {
    const rule = formRef.current?.routingRules?.[i]
    if (!rule) return
    handlePatchRule(i, {
      bands: rule.bands.includes(band)
        ? rule.bands.filter((b) => b !== band)
        : [...rule.bands, band],
    })
  }
  // Order IS the precedence (first match wins), so the operator needs to reorder rules.
  const handleMoveRule = (i: number, delta: number) => {
    const rules = [...(formRef.current?.routingRules ?? [])]
    const to = i + delta
    if (to < 0 || to >= rules.length) return
    ;[rules[i], rules[to]] = [rules[to], rules[i]]
    mutateRules(rules)
  }
  // The radio switch notice's policy: ONE writer (`setRadioSwitchPolicy`), saved on change, the
  // beta-channel shape. A failed write puts the choice back.
  const handleSetSwitchPolicy = (policy: RadioSwitchPolicy) => {
    const was = form?.radioSwitchPolicy ?? 'act'
    setForm((prev) => (prev ? { ...prev, radioSwitchPolicy: policy } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, radioSwitchPolicy: policy }
    void withErrorToast(() => setRadioSwitchPolicy(policy), t('settings.routing.policy.failed')).then((s) => {
      if (!s) {
        setForm((prev) => (prev ? { ...prev, radioSwitchPolicy: was } : prev))
        if (savedRef.current) savedRef.current = { ...savedRef.current, radioSwitchPolicy: was }
        return
      }
      // App reads the policy from its settings to decide whether to show the notice.
      onSaved?.()
    })
  }
  // The experience answer: ONE writer (`setExperienceLevel`), saved on change. It picks the
  // starting feature set as the wizard does, so whenever that would turn any screen off (whatever
  // the set is now, a named profile or a hand-tuned one) it asks first and names what would go.
  // Declined, nothing changes.
  // A "My station" profile was saved or removed (its own writer, not Save): the station's call,
  // grid, state and power may be the profile's now, so the form and its saved copy take them, with
  // the list, from the backend; the rest of the form is left as the operator has it.
  const handleStationProfilesChanged = () => {
    void refreshStationFields().then((fresh) => {
      if (fresh) onSaved?.()
    })
  }
  // The station's call, grid, state and power, its profiles and the one it is on, read again from
  // the backend into the form and its saved copy. Resolves whether it read them.
  async function refreshStationFields(): Promise<boolean> {
    const fresh = await saving.quiet(getSettings).catch(() => null)
    if (!fresh) return false
    const station: Partial<Settings> = {
      mycall: fresh.mycall,
      mygrid: fresh.mygrid,
      opState: fresh.opState,
      stationPowerW: fresh.stationPowerW,
      stationProfiles: fresh.stationProfiles,
      activeStationProfile: fresh.activeStationProfile,
    }
    takePage(station)
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...station }
    return true
  }

  const handleSetExperience = (level: ExperienceLevel) => {
    void (async () => {
      const label = EXPERIENCE_LEVELS.find((l) => l.value === level)?.label ?? level
      const goes = screensTurnedOff(level, features.enabled)
      if (
        goes.length > 0 &&
        !(await confirmDialog({
          title: t('settings.features.profile.confirm.title', { profile: label }),
          body: t('settings.station.experience.confirm.body', { screens: goes.map((f) => f.label).join(', ') }),
          confirmLabel: t('settings.features.profile.confirm.action'),
          danger: true,
        }))
      )
        return
      const s = await withErrorToast(() => setExperienceLevel(level), t('settings.station.experience.failed'))
      if (!s) return
      setForm((prev) => (prev ? { ...prev, experienceLevel: level } : prev))
      if (savedRef.current) savedRef.current = { ...savedRef.current, experienceLevel: level }
      const preset = featurePreset(level)
      features.applyProfiles(preset.profiles, preset.extraOn)
      onSaved?.()
    })()
  }
  const handleSetDefaultRadio = (id: number | null) => {
    void withErrorToast(() => setDefaultRadio(id), t('settings.radios.default.failed')).then(
      (s) => s && reloadRadios(),
    )
  }
  // The "test" affordance: ask the backend where a (band, mode) resolves, so the operator can check
  // the table without QSYing a rig. Answered by the same resolver the radio loop uses.
  const runRouteTest = (band: string, mode: RouteMode) => {
    setRouteTest({ band, mode })
    void routePreview(band, mode)
      .then((r) => setRouteTestResult(r.name))
      .catch(() => setRouteTestResult(null))
  }

  // EDIT a radio's config without touching what you're operating on: load that radio's profile
  // into the rig form LOCALLY (no backend call, no live rig swap, no dropped carrier). Save then
  // writes just this radio (via update_radio_profile) when it isn't the active one.
  const handleConfigureRadio = async (id: number) => {
    if (id === editingRadioId) return
    await saving.settle()
    if (
      waitingKeys().length > 0 &&
      !(await confirmDialog({
        title: t('settings.radios.edit.confirm.title'),
        body: t('settings.radios.edit.confirm.body'),
        confirmLabel: t('settings.radios.edit.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    const r = form?.radios?.find((p) => p.id === id)
    if (!r) return
    agree()
    showRadio(r)
    setEditingRadioId(id)
    setGroupOpen('radio', true)
    dirtyRef.current = false
  }

  // MAKE ACTIVE — the operating radio swap (carrier dropped first). Separate from Edit now, so
  // configuring a second rig no longer forces you to start operating on it.
  const handleMakeActive = async (id: number) => {
    await saving.settle()
    if (
      waitingKeys().length > 0 &&
      !(await confirmDialog({
        title: t('settings.radios.makeActive.confirm.title'),
        body: t('settings.radios.makeActive.confirm.body'),
        confirmLabel: t('settings.radios.makeActive.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    agree()
    void withErrorToast(() => setActiveRadio(id), t('settings.radios.switch.failed')).then((s) => {
      if (!s) return agreedRef.current.clear()
      void saving.settled(getSettings).then((full) => loadPage(full, id))
      onSaved?.()
    })
  }

  // Lazily fetch the full Hamlib catalog only the first time it's requested.
  const onToggleShowAllRigModels = (checked: boolean) => {
    setShowAllRigModels(checked)
    if (checked && allRigModels.length === 0 && !allRigModelsLoading) {
      setAllRigModelsLoading(true)
      getAllRigModels()
        .then(setAllRigModels)
        .catch(() => {})
        .finally(() => setAllRigModelsLoading(false))
    }
  }

  // Zero-config: scan connected USB radios.
  const onDetectRigs = async () => {
    setDetecting(true)
    // ONE detect for every radio kind (operator request: the USB-only scan
    // could never see a Flex): USB enumeration + LAN discovery in parallel;
    // either probe may fail without killing the other's results.
    const [rigs, flexes] = await Promise.all([
      withErrorToast(() => detectRigs(), t('settings.detect.usb.failed')),
      discoverFlex().catch((e) => {
        pushToast(
          t('settings.detect.flex.scanFailed', {
            error: String(e instanceof Error ? e.message : e),
          }),
          'info',
          6000,
        )
        return []
      }),
    ])
    setDetectedFlex(flexes)
    setDetecting(false)
    if (rigs) {
      setDetected(rigs)
      if (rigs.length === 0 && flexes.length === 0)
        pushToast(t('settings.detect.none'), 'info')
    }
  }

  // The list renews itself when a device is plugged in or out, and looks at once when the plug-in
  // message sent the operator here (`plugIn`). Its USB half only, and quietly: nobody pressed Detect.
  const lookAtUsb = async (): Promise<DetectedRig[]> => {
    const rigs = await detectRigs().catch(() => null)
    if (rigs) setDetected(rigs)
    return rigs ?? []
  }
  useEffect(() => onUsbDevicesChanged(() => void lookAtUsb()), [])
  const formLoaded = form != null
  useEffect(() => {
    if (!plugIn || !formLoaded) return
    onPlugInTaken?.()
    void (async () => {
      if (!plugIn.look && !(await handleAddRadio())) return
      const r = (await lookAtUsb()).find((d) => d.portName === plugIn.port && offersCat(d))
      if (r) applyDetectedRig(r)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugIn, formLoaded])

  // A sound card that came after the list was opened is in the pickers too.
  useEffect(() => {
    if (detected.some((r) => r.suggestedAudio && !audio.input.includes(r.suggestedAudio))) refreshAudio()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detected])
  const fillSound = (sound: ReturnType<typeof soundOf>) => {
    if (!formRef.current) return
    markDirty()
    formRef.current = { ...formRef.current, ...sound }
    setForm(formRef.current)
  }
  const awaitSoundCard = useLateSoundCard(lookAtUsb, () => formRef.current, fillSound)

  // The button to press after a found radio is filled in, as it reads for the radio on the page: one not
  // in use has nothing to test.
  const applyButton = () =>
    pickedRef.current === (activeRadioId ?? formRef.current?.activeRadio) ? t('settings.saving.applyTest') : t('settings.saving.apply')

  // One-click apply a detected rig: fill model (if identified) + port + its own sound card. Into the form
  // only: the radio set up stays as it is until the operator applies.
  const applyDetectedRig = (r: DetectedRig) => {
    const form = formRef.current
    if (!form) return
    markDirty()
    const baud = r.suggestedModel != null ? baudForRig(r.suggestedModel, form.baud) : null
    const radio = r.interfaceName == null
    const another = radio && fromAnotherRadio(r.portName, form)
    const applied = {
      ...form,
      ...(r.suggestedModel != null
        ? { rigModel: r.suggestedModel, rigModelName: r.suggestedModelName ?? '' }
        : {}),
      // The port is known and the model is not: a model and speed from another radio go.
      ...(asksForModel(r) && another ? { rigModel: 0, rigModelName: '', baud: NEW_RADIO_BAUD } : {}),
      // So does its connection, and what keyed it (`fromAnotherRadio`). A page with no radio yet
      // stands on VOX, which would leave the new one not keyed at all.
      ...(radio ? { rigConn: 'serial' } : {}),
      ...(another || (radio && (keyedElsewhere(r.portName, form) || (!form.rigModel && form.pttMethod === 'vox'))) ? { pttMethod: 'cat' } : {}),
      serialPort: r.portName,
      ...soundOf(r),
      ...(baud ? { baud } : {}),
      // A recognised interface cable keys a serial line, so pre-fill that much. The PTT PORT is
      // only filled when we actually know the answer: `interfaceSharesCatPort === true` means
      // one cable, so blank is correct. `null` means it varies by model — leave whatever the
      // operator already had rather than guessing, because a wrong keying port keys the wrong
      // radio, which is a TX-path error, not a cosmetic one.
      ...(r.interfacePttMethod ? { pttMethod: r.interfacePttMethod } : {}),
      ...(r.interfaceSharesCatPort === true ? { pttSerialPort: '' } : {}),
    }
    formRef.current = applied
    setForm(applied)
    detectedPick.picked(r.portName, asksForModel(r) && !applied.rigModel)
    awaitSoundCard(r, applied)
    if (r.interfaceName) {
      // A cable, not a radio: tell the operator the one thing still missing.
      pushToast(
        t('settings.detect.applied.interface', {
          device: r.interfaceName,
          port: r.portName,
          button: applyButton(),
        }),
        'success',
      )
    } else if (asksForModel(r) && !applied.rigModel) {
      // Ask for the model, with the list narrowed to the maker it looks like, then the CAT test,
      // which searches no other port. Never Auto-test from here: it opens every USB port, a radio's
      // keying port too. The words stand beside Test CAT (`modelWanted`).
      setCatResult(null)
      setRigFilter(r.looksLike?.length === 1 ? r.looksLike[0] : '')
    } else {
      pushToast(
        t('settings.detect.applied.review', {
          device: r.suggestedModelName ?? (r.product || t('settings.detect.unknownRadio')),
          port: r.portName,
          button: applyButton(),
        }),
        'success',
      )
    }
  }

  // One-click apply a discovered Flex: network conn via SmartSDR CAT's default
  // slice-A TCP port + the SmartSDR CAT dialect model (the WSJT-X-proven path). One model
  // serves BOTH product lines — SmartSDR CAT presents the same command set for a 6000 and an
  // 8000 (2026-08-17 Flex audit, critic gap #9), so a discovered FLEX-8400 lands here too.
  //
  // ⚠️ 127.0.0.1:5002 IS A WINDOWS FACT, NOT A FLEX FACT (2026-08-17 Flex audit, wave-1 #35/#58).
  // It is the SmartSDR CAT *app's* default slice-A port, and FlexRadio ships SmartSDR CAT and the
  // DAX drivers in the Windows suite ONLY. macOS has been a shipped platform since 1.5.0 and
  // Linux longer, and on both this address is a program that cannot be installed: the operator
  // got a config that fails Test CAT with an instant ECONNREFUSED and a toast naming software
  // they cannot obtain. So the localhost proxy is applied only where it can exist; elsewhere the
  // rig-model/conn/IP that ARE true are still applied, `rigAddr` is left for the operator, and
  // the toast says what to put there.
  const applyDetectedFlex = (f: { model: string; nickname: string; ip: string }) => {
    markDirty()
    setForm((prev) =>
      prev
        ? {
            ...prev,
            rigConn: 'network',
            ...(IS_WINDOWS ? { rigAddr: '127.0.0.1:5002' } : {}),
            rigModel: 2036,
            rigModelName: 'FlexRadio FLEX-6xxx / 8xxx (SmartSDR CAT)',
            // Keep the discovered radio IP — the native panadapter / DAX path connects to the rig
            // directly over VITA-49 at this address (CAT still rides the localhost SmartSDR proxy
            // above). Discovery already knows it; dropping it left the native features unreachable.
            flexRadioIp: f.ip || (prev.flexRadioIp ?? ''),
          }
        : prev,
    )
    // The radio is named by its MODEL plus, when it has one, the nickname its owner gave it —
    // both tokens, assembled here so the two sentences below each carry ONE `{{radio}}` slot.
    const named = `${f.model}${f.nickname ? ` "${f.nickname}"` : ''}`
    pushToast(
      IS_WINDOWS
        ? t('settings.detect.flex.applied', { radio: named, ip: f.ip, button: applyButton() })
        : t('settings.detect.flex.found', { radio: named, ip: f.ip }),
      'success',
    )
  }

  // FrequencyControl edits the in-form band/dial/sideband; it's persisted on Save.
  const setFreq = (dialMhz: number, band: string, mode: string) => {
    markDirty()
    setForm((prev) =>
      prev ? { ...prev, dialMhz, band: band || prev.band, sideband: mode } : prev,
    )
  }

  // Every save of the form: what the operator changed since the form loaded or last saved, over the
  // settings the backend holds now (settings/patch.ts). The form holds EVERY field, as it was when
  // Settings opened, so saving it whole wrote each one the operator had not touched back over
  // whatever had changed since: "use one radio" in the launch picker, a seat swap in the pop-out
  // scoreboard, the dial the rig had been tuned to (which the radio loop then commands).
  //
  // One exception: a form describing a radio other than the one being operated NOW — a switch it
  // has not caught up with yet. Its flat rig fields describe its own radio, the live ones the other
  // radio, and the backend folds a payload's flat fields into the radio its `activeRadio` names, so
  // a mix would stamp one radio's ports onto the other. That form goes whole, as it always did, and
  // the backend's own rule for a form that is not about the active radio applies. Except the contest's
  // master and pick: station-wide, and started, stopped or switched elsewhere since without this form
  // knowing, so they go as the station holds them unless this form changed them. A pick this form did
  // change is in `changes`, so the switch guard in `save` has already checked it.
  //
  // `forced` reaches the backend whatever the form held when it loaded: the contest-over checklist's
  // put-backs, which "what changed since" would drop when a value was changed elsewhere after Settings
  // opened (a seat swap in the pop-out scoreboard) and is being put back to what the form still holds.
  //
  // One list another writer adds to while the form is open: the 55-minute rule puts the stations it
  // stops on the JS8 "never acknowledge" list. The form's edit of it goes over the list as it is now
  // (`mergeListEdit`), so a station the rule added since Settings opened is never written away.
  //
  // The Open Spotting Network's settings the same way (`mergeKeyEdits`): only those the form changed.
  //
  // While the form shows a radio other than the one in use, its baseline holds THAT radio's fields
  // (`showRadio`), and a station-wide payload holds the radio in use's copy (`withActiveRadioConfig`).
  // Every field where the two radios differ would read as a change and put the copy back over the
  // radio in use: the cockpit's drive, a sound card set since. So the radio fields are left out of
  // the changes then (`stationWideChanges`), for every caller: Save, Test CAT, Auto-test and the two
  // confirmation downloads.
  const stationWideChanges = (payload: NonNullable<typeof form>): Partial<Settings> => {
    const changes = changedSince(savedRef.current, payload)
    return editingRadioId != null && editingRadioId !== payload.activeRadio ? splitRadioFields(changes).rest : changes
  }
  // ⛔ THE NETWORK'S SWITCHES ACT AT ONCE WHEN TURNED OFF, whatever else waits, is being saved, or is refused: what they
  // send stops now, not at an Apply that may never come. Turned on, they wait for it. Where the station does not take it,
  // that is said, and the switch goes back to on (`osnStaysOn`).
  const osnOff = (next: OsnSettings, off: OsnSwitch[]) => {
    // Not turned off after all: the switches show what is true, on and sending. The same press asks again. One turned
    // off again since has an answer of its own coming.
    const osnStaysOn = (off: OsnSwitch[], stood: OsnSettings | undefined) => {
      const held = savedRef.current?.osn
      if (!held) return
      const later = osnGoingRef.current.slice(off.length)
      const on = osnTurnedOff(withOsnOff(held, off), held).filter((k) => !later.includes(k))
      const back = Object.fromEntries(on.map((k) => [k, held[k]])) as Partial<OsnSettings>
      const show = (s: Settings): Settings => (s.osn ? { ...s, osn: { ...s.osn, ...back } } : s)
      if (formRef.current) formRef.current = show(formRef.current)
      setForm((prev) => prev && show(prev))
      saving.revise((values) => (values.osn ? { ...values, osn: { ...(values.osn as OsnSettings), ...back } } : values))
      if (on.includes('sendHeard')) setOsnHeardChoice(null)
      if (on.includes('figures')) setOsnFiguresChoice(null)
      if (later.length === 0) osnStoodRef.current = stood
    }
    const pressed = off.find((k) => osnOn(formRef.current?.osn, k)) ?? off[0]
    const either = next.takePart || next.showScores
    const before = osnStoodRef.current
    const stood = before ?? savedRef.current?.osn
    // Stopped by its own switch, the figures or the decodes are not given back by another one.
    osnStoodRef.current = stood && either ? withOsnOff(stood, off) : stood
    const name = {
      takePart: t('osn.settings.takePart.label'),
      showScores: t('osn.settings.showScores.label'),
      sendHeard: t('osn.settings.heard.label'),
      figures: t('osn.settings.figures.stop'),
      notices: t('osn.settings.notices.label'),
    }[pressed]
    osnGoingRef.current = [...osnGoingRef.current, ...off]
    // ⛔ An Apply pressed before it and not sent yet turns none of them on.
    saving.revise(({ osn, ...values }) => {
      const left = osn === undefined ? null : withOsnOff(osn as OsnSettings, off)
      return left && (left.takePart || left.showScores) ? { ...values, osn: left } : values
    })
    void saving.beside(async () => {
      try {
        const read = await switchOsnOff(off).catch(async (err: unknown) => {
          // Stored, and only the read after it failed: it is off.
          const live = await getSettings().catch(() => null)
          if (live?.osn && !off.some((k) => osnOn(live.osn, k))) return live
          throw err
        })
        if (read && off.some((k) => osnOn(read.osn, k))) {
          pushToast(t('settings.stationOnly.kept'), 'info')
          adoptSaved({ osn: read.osn })
          return
        }
        // A no, saved, answers the page that asks (as in `saveForm`). One to a switch that was only waiting to go on is
        // not saved yet.
        if (read && either && off.includes('sendHeard')) markOsnHeardSeen()
        if (read && either && off.includes('figures')) markOsnFiguresSeen()
        if (read) {
          onSaved?.()
          // No Undo: it would turn sharing on without an Apply.
          saving.say({ name, from: null, to: pressed === 'figures' ? null : t('settings.saving.off'), undo: null, radio: null })
          pushToast(pressed === 'figures' ? t('settings.saving.saved', { name }) : t('settings.saving.savedAs', { name, value: t('settings.saving.off') }), 'success')
        }
        // ⛔ The page's saved copy moves only once the save under way has ended: that one was made up from the copy as it
        // is, and a switch on in it would read as turned on since. An Apply takes what it carried as saved: this is later.
        await saving.answered()
        const was = savedRef.current?.osn
        if (savedRef.current && was) savedRef.current = { ...savedRef.current, osn: withOsnOff(was, off) }
        setSavedTick((n) => n + 1)
      } catch (err) {
        const why = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
        pushToast(`${t('settings.saving.refused', { names: name })} ${why}`.trim(), 'error', 12000)
        osnStaysOn(off, before)
      } finally {
        osnGoingRef.current = osnGoingRef.current.slice(off.length)
      }
    })
  }
  const saveForm = async (
    payload: NonNullable<typeof form>,
    forced: Partial<Settings> = {},
    changes: Partial<Settings> = stationWideChanges(payload),
  ) => {
    const saved = await patchSettings((live) => {
      const undoing = undoingRef.current
      if (undoing?.keys.some((k) => k in changes) && !undoing.stands(live as unknown as Record<string, unknown>, live)) throw SET_ELSEWHERE
      liveRef.current = live
      const whole: Partial<Settings> = {
        ...payload,
        fdActive: 'fdActive' in changes ? payload.fdActive : live.fdActive,
        fdEvent: 'fdEvent' in changes ? payload.fdEvent : live.fdEvent,
      }
      // The radio in use already has the Drive its slider set, and the form can show an older report of it.
      const { txLevel: _live, ...changed } = changes
      const sent: Partial<Settings> = { ...(live.activeRadio === payload.activeRadio ? changed : whole), ...forced }
      if ('js8HbAckDeny' in sent) {
        sent.js8HbAckDeny = mergeListEdit(savedRef.current?.js8HbAckDeny ?? [], payload.js8HbAckDeny ?? [], live.js8HbAckDeny ?? [])
      }
      if (sent.osn) sent.osn = mergeKeyEdits(savedRef.current?.osn, sent.osn, live.osn)
      return sent
    })
    // A no on the network's decodes switch, saved, is the operator's answer: the page about the decodes is
    // not shown afterwards (shell/osnRule.ts). A no to the band figures, saved, answers their page the same way.
    if (osnHeardChoice === false) markOsnHeardSeen()
    if (osnFiguresChoice === false) markOsnFiguresSeen()
    return saved
  }

  // Persist the rig form to the radio it actually describes.
  //
  // The backend contract is that a settings payload's `activeRadio` names the radio whose
  // config the flat fields describe (engine.rs apply_settings → sync_active_from_flat). The
  // per-radio Edit flow breaks that contract by design, so every write of the rig form has to
  // route through the per-radio verb instead. Only Save was taught this; Test CAT and Auto-test
  // were not, and a whole-settings save from either one stamped the EDITED radio's COM port,
  // model and audio devices onto the ACTIVE radio's profile — persisted, silent, and
  // unrecoverable. Operator report, 2026-07-25: both radios ended up on one set of comm ports.
  //
  // ⚠️ TWO WRITES, NOT ONE (#173). Routing the ENTIRE save through the per-radio verb was the
  // other half of the same mistake: `radioPatch()` carries per-radio CAT/audio/PTT/rotator
  // fields only, so while the panel was editing a non-active radio EVERY station-wide edit was
  // discarded — and the panel said "Saved". The reporter's was QRZ auto-upload, made on Logging
  // & Connectors, where nothing on screen even hints a radio is being edited. That is a SEAM,
  // not a field: `pttSerialPort`, the Flex three, `omnirigSlot`, `icomDataMode` and
  // `ampModel`/`ampPort` were each fixed by adding one more name to the patch, and no name
  // added there could ever have reached a station-wide setting. So send both.
  //
  // ORDER MATTERS: station-wide FIRST. A settings payload carries the whole `radios` array, and
  // the form's copy predates the per-radio patch — sent second it would write the edited radio
  // back to what it was, trading one silent loss for another.
  //
  // Takes the form explicitly: setForm is async, so a caller that just built a new form must
  // hand it over rather than let this read a stale closure.
  const settleDrive = async (next: NonNullable<typeof form>) => {
    const drive = driveLeftRef.current
    // A move made while that is on its way is the next Save's, under a name of its own.
    const left = drive && { ...drive, form: newDriveForm() }
    driveLeftRef.current = left
    // The form can show a lower level than the slider was left at: nothing may stay above what it shows.
    if (drive) await saveDriveEdit(Math.min(drive.level, next.txLevel), drive.form, next.activeRadio ?? 0)
    if (driveLeftRef.current === left) driveLeftRef.current = null
  }

  const persistRadioForm = async (next: NonNullable<typeof form>, forced: Partial<Settings> = {}) => {
    // Every save moves whatever the backend derives from the saved settings — today the
    // contest role preview, which is why it reads this rather than the form.
    setSavedTick((n) => n + 1)
    // What this Save changes, against the form as it was read: asked again below, of the station.
    const changed = changedSince(savedRef.current, next) as Record<string, unknown>
    // Whose they are, and what stood in their place, read just before each write: for Undo.
    const keys = Object.keys(changed).filter((k) => editingOtherRadio || !LIVE.includes(k as keyof Settings))
    const owner = keys.some((k) => (RADIO_FIELDS as string[]).includes(k)) ? (editingRadioId ?? next.activeRadio ?? null) : null
    let own: Record<string, unknown> = {}
    liveRef.current = null
    if (editingRadioId != null && editingRadioId !== next.activeRadio) {
      // `withActiveRadioConfig` puts the ACTIVE radio's own config back in the flat fields, so
      // the backend's flat→active fold is a no-op and the edited radio's ports/model/audio
      // cannot be stamped onto the one being operated (the 2026-07-25 report).
      //
      // The edited radio gets what the operator changed in its fields, over that radio as the
      // station holds it now (`patchRadio`): every other field is sent as stored. Sent whole, the
      // form's copy of every field it had not touched went back over the newer value: a sound card
      // or keying method set in the radio setup since was gone at the next Save of anything. Its
      // fields are kept out of the station-wide save, which describes the radio in use.
      // The radio's waterfall source (`nativeScope`) is one of those fields: a choice made in
      // the form is sent to the edited radio, never restored from its profile.
      const mycall = next.mycall.trim().toUpperCase()
      const { radio, rest } = splitRadioFields(changedSince(savedRef.current, { ...next, mycall }))
      // ⛔ Only where the station has something to take: a save of its settings empties the messages waiting to go out,
      // and an edit of a radio that is not in use must not.
      const answered = osnHeardChoice === false || osnFiguresChoice === false
      if (answered || Object.keys({ ...rest, ...forced }).length > 0) {
        await saveForm({ ...withActiveRadioConfig(next), mycall }, forced, rest)
      }
      await patchRadio(editingRadioId, (stored) => {
        const undoing = undoingRef.current
        if (undoing?.keys.some((k) => k in radio) && !undoing.stands(stored as unknown as Record<string, unknown>)) throw SET_ELSEWHERE
        own = Object.fromEntries(Object.keys(radio).map((k) => [k, (stored as unknown as Record<string, unknown>)[k]]))
        return { ...radioPatch({ ...stored, ...radio }), ...ownFields(radio) }
      })
    } else {
      await saveForm({ ...next, mycall: next.mycall.trim().toUpperCase() }, forced)
      await settleDrive(next)
    }
    // The form's `radios` is a copy, and the writes above changed the profiles it copies, so take
    // it again. Edit loads a radio from this copy and `withActiveRadioConfig` writes the operating
    // radio back from it: left stale, a saved baud, port or sound card came back on the radio
    // re-opened for Edit, and the operating radio's went back at the next save of the other one.
    // The station's record of the TX cards, too: the "" a pick put there asked for one read, at this
    // Save, and must not ride a later save, when the cards may have been renumbered since.
    const read = await getSettings()
    const { radios, txCardModels } = read
    const before = { ...(liveRef.current ? heldBy(liveRef.current, keys, owner) : {}), ...own }
    const wrote = heldBy(read, keys, owner)
    const moved = keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(wrote[k]))
    // A radio's own that it did not state cannot be taken back out of it: an edit leaves what it does not name.
    const cannot = Object.keys(own).some((k) => own[k] === undefined && (OWN_FIELDS as readonly string[]).includes(k))
    stoodRef.current = {
      radio: owner,
      undo: moved.length === 0 || cannot ? null : {
        back: Object.fromEntries(moved.map((k) => [k, before[k]])),
        wrote: Object.fromEntries(moved.map((k) => [k, wrote[k]])),
        profile: moved.some((k) => STATION_FIELDS.includes(k)) ? read.activeStationProfile : undefined,
      },
    }
    // …and the radio on the form's "Data modes use plain SSB" as the station now holds it: the save
    // that gives a radio its first model starts it ON for a radio with no DATA mode (a TS-480), so
    // the switch shows what that radio will be commanded in.
    const shown = radios?.find((r) => r.id === (editingRadioId ?? next.activeRadio))
    const plainSsb = shown?.dataModesPlainSsb !== undefined ? { dataModesPlainSsb: shown.dataModesPlainSsb } : {}
    // A setting this Save changed that the station keeps as it has it (set at the station only:
    // from afar, or while its screen is streamed; its field was locked after it was typed in) shows
    // the station's value now, a radio's from that radio, never the one typed, and says so.
    const kept: Record<string, unknown> = {}
    for (const key of read.stationOnlySettings ?? []) {
      if (!(key in changed)) continue
      const from = (shown && key in shown ? shown : read) as unknown as Record<string, unknown>
      if (from[key] !== (next as unknown as Record<string, unknown>)[key]) kept[key] = from[key]
    }
    if (Object.keys(kept).length > 0) pushToast(t('settings.stationOnly.kept'), 'info')
    // …but never over a change the form holds that this save did not carry: it waits for its Apply.
    const answered = { radios, txCardModels, ...plainSsb, ...kept }
    const adopt = (prev: Settings): Settings => {
      const holds = prev as unknown as Record<string, unknown>
      const sent = next as unknown as Record<string, unknown>
      return {
        ...prev,
        ...Object.fromEntries(
          Object.entries(answered).filter(([k]) => k === 'radios' || JSON.stringify(holds[k]) === JSON.stringify(sent[k])),
        ),
      }
    }
    if (formRef.current) formRef.current = adopt(formRef.current)
    setForm((prev) => (prev ? adopt(prev) : prev))
    // The baseline the next Save is diffed against (`saveForm`) holds the radio fields as the form
    // now holds them: the radio on the form, whichever it is, so only the operator's next edit of it
    // reads as a change. (The station-wide save of a form showing another radio leaves the radio
    // fields out, so the radio in use's drive and gain, moved in the cockpit since, are not sent.)
    // Test CAT and Auto-test save through here too, so the radio fields move here for every caller;
    // `commitSave` then takes the whole of what this returns.
    const saved = { ...next, radios, txCardModels, ...plainSsb, ...kept }
    // Only the fields the form holds: `radioPatch` fills in the ones a station never stored, and a baseline with more
    // in it than the form would read as changes nobody made.
    const patch = Object.entries({ ...radioPatch(saved), ...ownFields(saved) }).filter(([k]) => (saved as unknown as Record<string, unknown>)[k] !== undefined)
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...Object.fromEntries(patch), radios, txCardModels }
    return saved
  }

  // A station-wide save (LoTW/eQSL credentials, config profiles) that must NOT carry the rig
  // form's radio fields — while editing a non-active radio those describe the wrong radio, and
  // the backend would fold them into the active profile. Restore the active radio's own config
  // into the payload so the fold is a no-op; everything station-wide still persists.
  const withActiveRadioConfig = (next: NonNullable<typeof form>) => {
    const active = next.radios?.find((r) => r.id === next.activeRadio)
    return active ? { ...next, ...radioPatch(active), ...ownFields(active) } : next
  }

  // Test CAT (WSJT-X-style): save the form first so the radio loop reconfigures
  // (launching rigctld for CAT) from these exact values, then probe the rig and
  // show a green/red result with the read frequency or a specific error.
  const handleTestCat = async () => {
    if (!form || catTesting) return
    const press = saving.press(pressedIn('radio'))
    if (!form.mycall.trim()) {
      setError(t('settings.cat.callsignRequired'))
      return
    }
    setCatTesting(true)
    setCatResult(null)
    setError(null)
    try {
      // ⛔ What waits in another group, and a transmit safety value not saved yet, stay where they are.
      errorRef.current = ''
      if ((await answering(press.keys, null, () => saving.send(press))) !== 'saved') {
        if (goneRef.current) sayRefused([...press.keys])
        setCatResult({ ok: false, detail: errorRef.current || t('settings.cat.test.failed') })
        return
      }
      if (editingRadioId != null && editingRadioId !== form.activeRadio) {
        // test_cat reports the ACTIVE radio's CAT state — it has no radio argument. Running it
        // here would save this radio's config and then hand back a green tick earned by the
        // OTHER radio. A false green is worse than no test: it's what hid the CAT-flip bug
        // through a whole review. Say what was actually done instead.
        const name =
          form.radios?.find((r) => r.id === editingRadioId)?.name ??
          t('settings.radios.unnamed', { id: editingRadioId })
        setCatResult({ ok: true, detail: t('settings.cat.savedNotTested', { name }) })
      } else {
        const result = await testCat()
        setCatResult(result)
      }
    } catch (err) {
      // A refused save names why (Tauri rejects with the Err string), as Save shows it.
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
      setCatResult({ ok: false, detail: msg || t('settings.cat.test.failed') })
    } finally {
      setCatTesting(false)
    }
  }

  // Auto-test ports: probe each USB port (read-only) for the one that actually drives
  // the rig, then auto-fill + save the winning port/baud/model so CAT just works — no
  // guessing which COM port among a rig's several is the control port.
  const handleAutoTestPorts = async () => {
    const f = form
    if (!f) return
    const press = saving.press(pressedIn('radio'))
    const page = (s: Settings | null) => ({ ...(s ?? f) }) as unknown as Record<string, unknown>
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const [asPressed, wasSaved] = [page(formRef.current), page(savedRef.current)]
    // An earlier press still under way is no later one, though it is saved after this.
    const before = { ...wasSaved, ...saving.sentNow() }
    setCatTesting(true)
    setAutoTestSecs(0)
    setCatResult(null)
    setError(null)
    try {
      await saving.settle()
      const atStart = page(savedRef.current)
      // Probe on behalf of the radio being CONFIGURED, not the one being operated — its Hamlib
      // model is what seeds a bridge-chip port, and an Icom answers only at its own CI-V address.
      const r = await probeCatPorts(editingRadioId ?? f.activeRadio)
      // Another radio took the page while the ports were asked: what was found is not that one's.
      const moved = () => pickedRef.current !== (editingRadioId ?? f.activeRadio)
      if (r.found && !moved()) {
        // Apply port + baud (confirmed working). Only trust the MODEL when it wasn't a guess — a
        // seeded common-rig probe can be answered by a same-family sibling (FT-991A on the FTDX10
        // probe), so keep the operator's Rig Model rather than persisting a wrong one.
        const found: Record<string, unknown> = {
          serialPort: r.portName,
          baud: r.baud,
          pttMethod: 'cat',
          ...(r.modelSeeded
            ? {}
            : { rigModel: r.model, rigModelName: r.modelName }),
        }
        errorRef.current = ''
        // Asked as its turn comes: an Apply pressed while the ports were tried has been answered by then.
        const answer = await saving.send(press, async ({ values, ...rest }) => {
          const [now, saved] = [page(formRef.current), page(savedRef.current)]
          const appliedSince = (k: string) =>
            !same(saved[k], atStart[k]) || (!same(atStart[k], wasSaved[k]) && !same(atStart[k], before[k]))
          // ⛔ The operator applied a connection of their own since: that is the later press, and it stays.
          if (moved() || ['rigConn', 'serialPort', 'baud', 'rigModel'].some(appliedSince)) return null
          const use = Object.fromEntries(Object.entries(found).filter(([k]) => !appliedSince(k)))
          // Over the page as it stands: a box changed since the press keeps what is in it, and waits.
          const untouched = Object.entries(use).filter(([k]) => same(now[k], asPressed[k]))
          const next = { ...now, ...Object.fromEntries(untouched) } as unknown as Settings
          formRef.current = next
          setForm(next)
          // ⛔ The connection it found, and of the radio's group as it was pressed only what still waits with that
          // value: never an old one over what was applied or put back since.
          const waitsStill = Object.entries(values).filter(([k, v]) => !appliedSince(k) && same(now[k], v) && !same(saved[k], v))
          return saving.store({ ...rest, values: { ...Object.fromEntries(waitsStill), ...use } })
        })
        setCatResult(
          answer === 'saved'
            ? { ok: true, detail: `✓ ${r.detail}` }
            : { ok: false, detail: answer === null ? r.detail : errorRef.current || t('settings.cat.autoTest.failed') },
        )
      } else {
        setCatResult({ ok: false, detail: r.detail })
      }
    } catch (err) {
      // A refused save names why (Tauri rejects with the Err string), as Save shows it.
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
      setCatResult({ ok: false, detail: msg || t('settings.cat.autoTest.failed') })
    } finally {
      setCatTesting(false)
      setAutoTestSecs(null)
    }
  }

  // Config profiles: snapshot the current settings under a name, then switch the whole
  // rig/antenna/CAT/band setup in one move (loading applies via the normal Save path).
  const handleSaveProfile = async () => {
    if (!form || !newProfileName.trim()) return
    await saving.settle()
    // Snapshot the last-SAVED settings, never the dirty form — a half-edited
    // form must not become a named configuration.
    const saved = await getSettings()
    setProfiles(saveProfile(newProfileName, saved))
    pushToast(t('settings.profiles.saved', { name: newProfileName.trim() }), 'success')
    setNewProfileName('')
  }
  const handleLoadProfile = async () => {
    const p = profiles.find((x) => x.name === selectedProfile)
    if (!p) return
    // MERGE onto the current settings (see profiles.mergeProfile): identity,
    // license class, the radio roster and sync cursors never import, and a key
    // the profile predates keeps its current value — the raw replay this
    // replaces silently removed the per-mode power ceilings from any profile
    // saved before those fields existed.
    // Read and written as one: what another save on this page changes meanwhile (a network switch turned off) is
    // neither missed by the read nor written back.
    await saving.alone(async () => {
      const merged = await inSettingsQueue(async () => {
        const next = mergeProfile(await getSettings(), p.settings)
        await setSettings(next)
        return next
      })
      // A profile is a whole-station config, so the form no longer describes whichever radio was
      // being edited — drop back to the active radio (the MACHINE's, never the profile's).
      loadPage(merged)
      saving.clearLast()
    })
    onSaved?.()
    pushToast(t('settings.profiles.loaded', { name: p.name }), 'success')
  }

  const handleDeleteProfile = () => {
    if (!selectedProfile) return
    setProfiles(deleteProfile(selectedProfile))
    setSelectedProfile('')
  }

  const onSetIcomLanPassword = async () => {
    const [typed, id] = [icomLanPw, icomLanRadioId]
    if (!typed || id == null) return
    const ok = await withErrorToast(
      () => setLogin('radio', typed, () => setIcomLanPassword(id, typed)).then(() => true),
      t('settings.rigControl.icomLan.password.saveFailed'),
    )
    if (ok) {
      setIcomLanPw((now) => (now === typed ? '' : now))
      if (pickedRef.current === id) setIcomLanPwSaved(true)
      pushToast(t('settings.rigControl.icomLan.password.setDone'), 'success')
    }
  }

  const onClearIcomLanPassword = async () => {
    if (icomLanRadioId == null) return
    const ok = await withErrorToast(async () => {
      await clearIcomLanPassword(icomLanRadioId)
      return true
    }, t('settings.rigControl.icomLan.password.clearFailed'))
    if (ok) {
      setIcomLanPw('')
      setIcomLanPwSaved(false)
      pushToast(t('settings.rigControl.icomLan.password.clearDone'), 'success')
    }
  }

  // THE CHECKS BEFORE A SAVE. `next` is the station as this save would leave it: the settings in `keys` as the form
  // has them, everything else as saved. So each check asks about THIS change, and a setting that is wrong elsewhere
  // never stops another from being saved.
  const checked = async (next: Settings, keys: readonly string[]): Promise<SaveAnswer> => {
    const has = (...k: (keyof Settings)[]) => k.some((x) => keys.includes(x))
    if (has('mycall') && !next.mycall.trim()) {
      // Don't dead-end on another tab: route the operator to where the fix is, with the reason.
      setTab('station')
      setError(t('settings.save.callsignFirst'))
      return 'held'
    }
    // The position name is MANDATORY once club sync is configured, and only then — a station
    // that never joins a club event owes nobody a tent name. It is what the club band board
    // shows, and an operator who deliberately clears it has to be told here, at the moment they
    // do it: the alternative is what the club Field Day report described, a board reading the
    // name it was joined under (or the raw position id) with nothing on screen explaining why.
    // Same shape as the callsign refusal above — route to the tab that holds the fix, never a
    // greyed Save button with no reason.
    //
    // ⚠️ ON THE CHANGE, NEVER ON THE STATE. `fd_position_name` ships empty and nothing
    // backfills it — no migration, no wizard step — so a club host who has been running for
    // months without one would have had EVERY save refused by a state test: change an audio
    // device at 02:00 mid-event and get bounced to a tab you were not on, with your fix
    // unsaved. It also buys nothing there, because an unnamed position already calls itself
    // by its callsign on the wire. So this asks only whether THIS save turns club sync on, or
    // takes away a name that was already there. (The shipped settings reference described this
    // narrower rule all along; the code was the half that overreached.)
    if (has('fdHostEnable', 'fdJoinAddr', 'fdPositionName') && positionNameMissing(savedRef.current, next)) {
      setTab('contesting')
      setError(t('settings.save.fdPositionName'))
      setPosNameInvalid(true)
      return 'held'
    }
    // JS8Call will not let @APRSIS or @JS8NET be joined as a group: while either is in the Groups
    // field its Settings refuses OK, whatever else changed ("%1 is a group that cannot be joined",
    // Configuration.cpp:2449-2453, asked by accept() at :2595), reading the field upper-cased. So
    // does this Save, a settings file from a Nexus that accepted one included. Only this Save:
    // the switches here that save on the click, a cockpit's own settings and the backend's own
    // writers (window places, band and rig state) never pass through it, and the engine never
    // joins the group either way.
    const unjoinable = (next.js8Groups ?? [])
      .map((g) => g.trim().toUpperCase())
      .find((g) => JS8_UNJOINABLE_GROUPS.includes(g))
    if (has('js8Groups') && unjoinable) {
      setTab('js8')
      setError(t('settings.save.js8GroupCannotJoin', { group: unjoinable }))
      return 'held'
    }
    // JS8Call's Settings refuse a CQ message that is not empty, does not start with CQ and does not
    // hold the callsign (Configuration.cpp:3003-3008), and so does this Save.
    if (has('js8CqText', 'mycall') && js8CqTextRefused(next.js8CqText ?? '', next.mycall ?? '')) {
      setTab('js8')
      setError(t('settings.save.js8CqText'))
      return 'held'
    }
    // "Share this radio with other programs" and "Share by TCI" on one port: whichever starts
    // second cannot have it, and the operator would find out from a refusal in the log. Refused ON
    // THE CHANGE, as the position name is: a station that already holds the two on one port (an
    // older file, or a computer driving the station, where both are the station's) still saves
    // everything else.
    const portClash = sharePortClash(next)
    if (portClash !== null && portClash !== sharePortClash(savedRef.current)) {
      setTab('programs')
      setError(t('settings.save.tciServerPortClash', { port: portClash }))
      return 'held'
    }
    // Check the RADIO before saving it. Until now the callsign was the only validated field, so
    // every way of getting the rig wrong saved silently and then behaved like broken hardware —
    // the symptom always shows up far from the cause. Errors block and name the fix; warnings are
    // stated and the operator proceeds, because an unusual-but-correct station must never be
    // locked out of its own configuration by a heuristic.
    // A network login kept for a radio that is not on that connection says nothing about the one it is on.
    const asksRig = (k: string) => groupOf(k) === 'radio' && !(next.rigConn !== 'icomlan' && ICOM_LAN_LOGIN.includes(k))
    const rigProblems = !keys.some(asksRig) ? rigChecks : checkRigForm(
      next,
      serialPorts,
      portlessRigModels,
      portInfos,
      audioInfos,
      icomLanPwSaved,
    )
    setRigChecks(rigProblems)
    if (rigProblems !== rigChecks && blocks(rigProblems)) {
      setTab('radio')
      setError(
        rigProblems.find((c) => c.level === 'error')?.message ?? t('settings.save.checkRadio'),
      )
      return 'held'
    }
    // ⭐ A SAVE NEVER SWITCHES A RUNNING CONTEST. The station ends the running contest and starts the
    // picked one when a save carries a different pick (`save_switches_contest`); from this form that
    // was one stray click and a Save. While a contest runs the Event switch and the picker are locked,
    // so the only pick this form can hold against it is one made before it started: that Save is
    // refused whole, saying so. "Running" is the live station's (the snapshot), never this form's
    // copy. Switching is the contest setup's (Switch contest…), which asks first.
    const writing = changedSince(savedRef.current, next)
    if (fieldDay && 'fdEvent' in writing && ((writing.fdEvent ?? '').trim() || 'arrlfd') !== (fieldDay.event || 'arrlfd')) {
      setTab('contesting')
      setError(t('settings.save.contestRunning', { contest: contestName(fieldDay.event || 'arrlfd'), pick: pickedContest }))
      return 'held'
    }
    // ⭐ THE STATION'S CALL CHANGED WHILE A CONTEST ENTRY RUNS asks once before it saves (the
    // operator's decision, 2026-11-01): an entry is operated under one call (ARRL Field Day rules
    // 6.12 and 6.2), and its log and Cabrillo stay under the call it was started with. Asked of the
    // station's call only, never the operator at the key (`fdOperator`), whom a club rotates. A
    // Save that turns the contest off is the checklist's below, and asks nothing here.
    const entryCall = entryCallChanged(savedRef.current, next, fieldDay)
    if (
      entryCall &&
      !(await confirmDialog({
        title: t('settings.save.entryCall.title'),
        body: t('settings.save.entryCall.body', { call: entryCall }),
        confirmLabel: t('settings.save.entryCall.action'),
      }))
    ) {
      // Declined: the call the station has stays, on the page too.
      const mycall = savedRef.current?.mycall ?? ''
      if (formRef.current) formRef.current = { ...formRef.current, mycall }
      setForm((prev) => (prev ? { ...prev, mycall } : prev))
      return 'held'
    }
    // ⭐ THE CONTEST-OVER CHECKLIST (ContestOverDialog.tsx): a Save that turns Contest mode off
    // offers it FIRST and saves nothing until it is answered — the merge and the export need the
    // session the mode holds. "Now" is what this Save would leave: the live settings, with this
    // form's own changes. It says the club chip's count of contacts the host does not have yet.
    // With nothing to offer or say, the Save goes ahead as it always did.
    if (savedRef.current?.fdActive === true && !next.fdActive) {
      const live = await getSettings()
      const offer = contestOverOffer(
        { ...live, ...changedSince(savedRef.current, next) },
        fieldDay?.log?.length ?? 0,
        fieldDay?.event,
        fieldDay?.club?.queued ?? 0,
      )
      if (hasOffer(offer)) {
        setOverVia('save')
        setOverOffer(offer)
        return 'asked'
      }
    }
    return commitSave(next).then(
      () => 'saved' as const,
      () => 'held' as const,
    )
  }

  // SAVE THESE SETTINGS AND NO OTHERS: what else the form holds changed goes as it is saved, so nothing that waits
  // for its Apply or its own Save ever rides along.
  // ⛔ Written as they stood when they were pressed (`Press`), never as the page has them by now. A radio's own are for
  // the radio that was on the page then.
  const saveOnly = async (press: Press): Promise<SaveAnswer> => {
    if (!formRef.current || !savedRef.current) return 'held'
    errorRef.current = ''
    // The box's own limits, which a form asks before it is sent and nothing here sends.
    if (press.wrong) {
      const { name, why } = press.wrong
      setError(why ? `${name}: ${why}` : t('settings.saving.refused', { names: name }))
      return 'held'
    }
    const values = press.radio === pickedRef.current ? press.values : splitRadioFields(press.values).rest
    const keys = Object.keys(values)
    if (press.keys.length > 0 && keys.length === 0) return 'held'
    return checked(savedWith(values), keys)
  }
  /** The station's settings as this page knows them saved, with only these changed. */
  const savedWith = (values: Partial<Settings>): Settings =>
    ({ ...onlyThese(formRef.current!, savedRef.current!, saving.changed(), []), ...values })

  // What the page saves by itself (`useSaving`). The Drive and the RX gain of the radio in use moved in the radio as
  // the slider moved: the station is told the slider was let go, and no save of the settings follows, which would
  // empty the messages waiting to go out.
  const saveDue = async (press: Press): Promise<SaveAnswer> => {
    const keys = Object.keys(press.values)
    const live = editingOtherRadio ? [] : keys.filter((k) => LIVE.includes(k as keyof Settings))
    const rest = Object.fromEntries(Object.entries(press.values).filter(([k]) => !live.includes(k)))
    if (live.length > 0 && formRef.current && savedRef.current) {
      const now = formRef.current
      await settleDrive(now).catch(() => pushToast(t('settings.audio.txPower.failed'), 'error'))
      savedRef.current = { ...savedRef.current, ...Object.fromEntries(live.map((k) => [k, press.values[k]])) }
    }
    return live.length > 0 && Object.keys(rest).length === 0 ? 'saved' : saveOnly({ ...press, values: rest })
  }

  // A confirmation download signs in with the login on the page: it saves that service's own group first, and
  // nothing else that waits.
  const saveLogin = (payload: Settings, group: ApplyGroup): Promise<AppSnapshot> =>
    saving.send(saving.press(pressedIn(group)), async (press) => {
      const { values } = press
      const line = lineOf(press)
      const was = savedRef.current ?? payload
      const next = { ...payload, ...values }
      const keep = [...Object.keys(values), 'lotwLastQsl', ...(editingOtherRadio ? RADIO_FIELDS : [])]
      const saved = await saveForm(onlyThese(next, was, Object.keys(changedSince(was, next)), keep))
      if (savedRef.current) savedRef.current = { ...savedRef.current, ...values }
      setSavedTick((n) => n + 1)
      if (line) saving.say({ ...line, undo: null, radio: null })
      return saved
    })

  const saving = useSaving({ form, formRef, baseline: savedRef, edited: dirtyRef, save: (press) => saveDueRef.current(press), stood: stoodRef, shows: pickedRef, lineOf: (press) => lineOf(press) })
  const lineOf = (press: Press) =>
    savedRef.current && formRef.current && savedLine(press, savedRef.current, formRef.current, (form?.radios?.length ?? 1) > 1 ? pickedRadioName : null)
  // A save of another radio's setting that ended after the page moved on is no news of the one shown.
  const last = saving.last && (saving.last.radio === null || saving.last.radio === pickedId) ? saving.last : null
  saveDueRef.current = saveDue
  const waitingKeys = (): string[] => saving.changed().filter(waits)
  const waitingIn = (group: ApplyGroup): string[] => waitingKeys().filter((k) => groupOf(k) === group)
  // ⛔ What a press on this group's button sends: also what an earlier one still under way has with another value.
  const pressedIn = (group: ApplyGroup): string[] =>
    [...new Set([...waitingIn(group), ...saving.changedSincePress().filter((k) => groupOf(k) === group)])]
  const nameWaiting = (key: string) => waitingName(key, saving.shownOf(key))
  // The names of these settings. One that only moves with another (a radio's model name) has none of its own, and is
  // named only where nothing else is.
  const namesOf = (keys: string[]): string[] => {
    const named = keys.filter((k) => nameWaiting(k) !== k)
    return [...new Set((named.length > 0 ? named : keys).map(nameWaiting))]
  }
  // Typed on the page and not at the station. The radio in use has its Drive and RX gain as the slider moves.
  const unsentKeys = () => saving.unsent().filter((k) => editingOtherRadio || !LIVE.includes(k as keyof Settings))
  // A password or key typed beside its Set button and not Set, by its box's name. One that is being Set as this is
  // asked is left out with `notSent`.
  const typedSecrets = (notSent = false) =>
    [
      [lotwPw, t('settings.confirmations.lotw.password.label')],
      [eqslPw, t('settings.confirmations.eqsl.password.label')],
      [qrzPw, t('settings.confirmations.qrz.password.label')],
      [qrzKey, t('settings.confirmations.qrz.apiKey.label')],
      [hamqthPw, t('settings.confirmations.hamqth.password.label')],
      [clublogPw, t('settings.confirmations.clublog.password.label')],
      [hrdlogCode, t('settings.confirmations.hrdlog.code.label')],
      [wrlKey, `World Radio League ${t('settings.confirmations.wrl.key.label')}`],
      [rbToken, t('settings.confirmations.repeaterbook.token.label')],
      [cloudlogKey, `Cloudlog / Wavelog ${t('settings.confirmations.cloudlog.apiKey.label')}`],
      [icomLanPw, t('settings.rigControl.icomLan.password.label')],
    ].flatMap(([typed, name]) => (typed.trim() && !(notSent && [...pressedRef.current].some((p) => p.secret === typed)) ? [name] : []))
  // PRESSED AND NOT ANSWERED YET: an Apply, a SET, a network switch turned off. Leaving the page meanwhile does not call
  // it unsent: its own answer says what became of it, on whatever screen is up then. What was typed since is unsent.
  const answering = <R,>(keys: readonly string[], secret: string | null, job: () => Promise<R>): Promise<R> => {
    const now = formRef.current as unknown as Record<string, unknown> | null
    const mine: Pressed = { values: new Map(keys.map((k) => [k, JSON.stringify(now?.[k])])), secret, done: Promise.resolve() }
    pressedRef.current.add(mine)
    const p = job()
    mine.done = p.then(() => {}, () => {}).then(() => void pressedRef.current.delete(mine))
    return p
  }
  // All that differs in the network's table is switches being turned off at this moment.
  const osnOnlyOff = (): boolean => {
    const [now, was, off] = [formRef.current?.osn, savedRef.current?.osn, osnGoingRef.current]
    return now !== undefined && was !== undefined && off.length > 0 && Object.keys(mergeKeyEdits(withOsnOff(was, off), now, {} as OsnSettings)).length === 0
  }
  const isAnswering = (key: string): boolean => {
    const now = JSON.stringify((formRef.current as unknown as Record<string, unknown> | null)?.[key])
    return [...pressedRef.current].some((p) => p.values.get(key) === now)
  }
  const sayNotSent = (names: string[]) => {
    if (names.length > 0) pushToast(t('settings.saving.notSent', { names: names.join(', ') }), 'info', 12000)
  }
  // ⛔ EVERY WAY A TYPED VALUE LEAVES THE PAGE UNSAVED comes here, and is named: something else takes its box
  // (`takePage`), or Settings closes. A Nexus that closes runs nothing: the note below holds the names for its next start.
  const sayLost = (keys: string[], secrets: string[] = []) => {
    const refused = saving.refused().filter((k) => keys.includes(k))
    sayNotSent([...namesOf(keys.filter((k) => !refused.includes(k))), ...secrets])
    sayRefused(refused)
  }
  // The station's own values take these boxes (all of them with `whole`): another radio, another profile, a backup.
  const takePage = (next: Partial<Settings>, whole = false) => {
    const now = formRef.current as unknown as Record<string, unknown> | null
    const then = next as Record<string, unknown>
    const json = JSON.stringify
    if (now) {
      sayLost(
        unsentKeys().filter(
          (k) => (whole || k in then) && (json(now[k]) !== json(then[k]) || (RADIO_FIELDS as string[]).includes(k)) && agreedRef.current.get(k) !== json(now[k]),
        ),
      )
    }
    agreedRef.current.clear()
    strike(whole && now ? Object.keys(now) : Object.keys(then))
    const page = (prev: Settings | null) => (whole ? (next as Settings) : prev && { ...prev, ...next })
    formRef.current = page(formRef.current)
    setForm(page)
  }
  // The whole page as the station has it now, for the radio in use or for `radio`.
  const loadPage = (fresh: Settings, radio = fresh.activeRadio) => {
    takePage(withValidLowTone(fresh), true)
    dirtyRef.current = false
    savedRef.current = fresh
    driveLeftRef.current = null
    setOsnHeardChoice(null)
    setOsnFiguresChoice(null)
    osnStoodRef.current = undefined
    setEditingRadioId(radio)
  }
  // The operator was asked and gave up what waits now: it is not named again as it goes, and nothing typed later is meant.
  const agree = (keys: readonly string[] = waitingKeys()) => {
    const now = formRef.current as unknown as Record<string, unknown> | null
    agreedRef.current = new Map(keys.map((k) => [k, JSON.stringify(now?.[k])]))
  }
  // The same of a value Nexus or the station did not take, still as typed on the page: with the reason it was given.
  const sayRefused = (keys: string[] = saving.refused()) => {
    const names = namesOf(keys)
    if (names.length === 0) return
    pushToast(`${t('settings.saving.notTaken', { names: names.join(', ') })} ${errorRef.current}`.trim(), 'error', 12000)
  }

  // One group's Apply, or a transmit safety value's Save: these settings, once nothing else is being saved.
  const applyKeys = async (keys: string[]): Promise<SaveAnswer> => {
    const press = saving.press(keys)
    const answer = await answering(keys, null, () => saving.send(press).catch(() => 'held' as const))
    // The page that would have shown why has gone.
    if (answer === 'held' && goneRef.current) sayRefused(keys)
    return answer
  }
  // SET beside a password, for every service whose login is a name and a secret (#754): the name waiting in that login's
  // own group is saved first, and nothing else that waits; then `ask`, where there is a question; then `store`, the
  // secret. Throws, in words for the page, where nothing more may be stored: the caller then says nothing is saved.
  // ⛔ WHAT STOOD IN THE BOXES AS SET WAS PRESSED IS WHAT COUNTS. The save waits its turn and the keychain can be slow:
  // the boxes are compared as the turn comes, and the station's own names just before the secret is stored and after it.
  // Another radio or profile on the page, a name typed on, another window: never a secret under a name nobody pressed
  // SET for, and never "saved" then.
  // ⛔ An Icom network login is never saved from here: an address saved on a connected radio connects it again, and a new
  // password beside an old address is sent there. While its address, user or port waits, nothing is stored.
  // ⛔ Called before anything is awaited: a press through a stream is known only while it is handled, and what follows
  // the wait could not be refused by it any more. Where the password itself will be refused, no name is saved either.
  // One SET at a time on a login: with a slow keychain an earlier password could otherwise be stored after a later one.
  const setLogin = <A,>(
    group: LoginGroup,
    secret: string,
    store: (asked: A | undefined) => Promise<unknown>,
    ask?: () => Promise<A | undefined>,
  ): Promise<void> => {
    const before = loginTurns.current.get(group)
    const p = answering(group === 'radio' ? [] : waitingIn(group), secret, () => setLoginNow(group, before, store, ask))
    // One refused at once is over before the one it stood behind.
    loginTurns.current.set(group, Promise.all([before, p.catch(() => undefined)]))
    return p
  }
  const setLoginNow = async <A,>(
    group: LoginGroup,
    before: Promise<unknown> | undefined,
    store: (asked: A | undefined) => Promise<unknown>,
    ask?: () => Promise<A | undefined>,
  ): Promise<void> => {
    if (drivesAnotherStation()) throw new Error(t('client.refused.shackOnly'))
    if (isStreamInput() || watched) throw new Error(t('remote.lan.keysLockedWhileStreamed'))
    const names: readonly string[] = LOGIN_NAMES[group]
    const boxes = group === 'radio' ? ICOM_LAN_LOGIN : Object.keys(APPLY_GROUPS[group].keys)
    const onPage = () => {
      const now = formRef.current as unknown as Record<string, unknown>
      return Object.fromEntries(boxes.map((k) => [k, String(now[k] ?? '').trim()]))
    }
    const pressed = onPage()
    const press = saving.press(group === 'radio' ? [] : pressedIn(group))
    const radio = group === 'radio' ? (pickedRef.current ?? null) : null
    const named = (keys: readonly string[]) => keys.map(nameWaiting).join(', ')
    const missing = names.filter((k) => !pressed[k])
    if (missing.length > 0) throw new Error(t('settings.confirmations.credential.nameFirst', { names: named(missing) }))
    if (group === 'radio') {
      const bad = checkRigForm(formRef.current!, serialPorts, portlessRigModels, portInfos, audioInfos, icomLanPwSaved).find((c) => c.level === 'error')
      if (bad) throw new Error(bad.message)
    }
    const changedSince = (keys: readonly string[]) => new Error(t('settings.confirmations.credential.changedSince', { names: named(keys) }))
    const stillNamed = async () => {
      const live = await getSettings()
      const asSet = group === 'radio' ? boxes : names
      const holds = heldBy(live, [...asSet, `${group}Upload`], radio)
      const moved = asSet.filter((k) => String(holds[k] ?? '').trim() !== pressed[k])
      if (moved.length === 0) return
      // The box shows the station's name, unless something else is being typed there: SET pressed again is for that one.
      const open = saving.changed()
      if (radio === null || radio === pickedRef.current) {
        adoptSaved(Object.fromEntries(Object.entries(holds).filter(([k, v]) => v !== undefined && !open.includes(k))) as Partial<Settings>)
      }
      throw changedSince(moved)
    }
    await before
    await saving.send(press, async ({ values, ...rest }) => {
      const now = onPage()
      const moved = boxes.filter((k) => now[k] !== pressed[k])
      if (moved.length > 0 || (radio !== null && radio !== pickedRef.current)) throw changedSince(moved.length > 0 ? moved : names)
      const keys = waitingIn(group).filter((k) => boxes.includes(k))
      if (keys.length === 0) return
      if (group === 'radio') throw new Error(t('settings.rigControl.icomLan.password.applyFirst', { names: named(keys) }))
      const saved = named(keys)
      const login = Object.fromEntries(Object.entries(values).filter(([k]) => keys.includes(k)))
      if ((await saving.store({ ...rest, values: login })) !== 'saved') throw new Error(`${t('settings.saving.refused', { names: saved })} ${errorRef.current}`.trim())
      pushToast(t('settings.saving.saved', { name: saved }), 'success')
    })
    const asked = await ask?.()
    await stillNamed()
    await store(asked)
    await stillNamed()
  }
  // A sound card on its own has nothing to ask the radio, and only the radio in use can be asked. While it is being
  // asked, or its port searched for, an Apply saves and asks nothing more.
  const asksRadio = (keys: string[]): boolean =>
    !catTesting && !editingOtherRadio && (form?.rigModel ?? 0) !== 0 && keys.some((k) => !SOUND_KEYS.includes(k as SettingKey))
  const applyGroup = async (group: ApplyGroup) => {
    // The radio in use is applied and asked: Test CAT's own press, which applies its group first.
    if (group === 'radio' && asksRadio(pressedIn(group))) await handleTestCat()
    else await applyKeys(pressedIn(group))
  }
  // Pressed and not sent yet, and now put back or gone from the page: it is not sent.
  const strike = (keys: readonly string[]) =>
    saving.revise((values) => Object.fromEntries(Object.entries(values).filter(([k]) => !keys.includes(k))))
  const putBack = (keys: string[]) => {
    const was = savedRef.current as unknown as Record<string, unknown> | null
    if (!was) return
    const old = Object.fromEntries(keys.map((k) => [k, was[k]])) as Partial<Settings>
    const names = namesOf(keys).join(', ')
    if (formRef.current) formRef.current = { ...formRef.current, ...old }
    setForm((prev) => (prev ? { ...prev, ...old } : prev))
    strike(keys)
    saving.release(keys)
    saving.say({ name: names, from: null, to: null, undo: null, back: true, radio: keys.some((k) => (RADIO_FIELDS as string[]).includes(k)) ? (pickedRef.current ?? null) : null })
    setError(null)
  }
  // ⛔ Asked of the station first: a value, a radio or a profile changed elsewhere since is not this Undo's to change.
  const undoLast = async () => {
    if (!last?.undo) return
    const { undo, radio: owner, name, from, to } = last
    saving.clearLast()
    const wrote = undo.wrote as Record<string, unknown>
    const keys = Object.keys(wrote)
    const what = name || nameWaiting(keys[0])
    const stands = (now: Record<string, unknown>, live?: Settings) =>
      keys.every((k) => JSON.stringify(now[k]) === JSON.stringify(wrote[k])) &&
      (live === undefined || undo.profile === undefined || undo.profile === live.activeStationProfile)
    undoRefusedRef.current = async () => {
      pushToast(t('settings.saving.notUndone', { name: what }), 'info', 12000)
      adoptSaved(heldBy(await getSettings(), keys, owner) as Partial<Settings>)
    }
    await saving
      .alone(async () => {
        const live = await getSettings()
        const here = owner === null || (owner === pickedRef.current && live.activeRadio === formRef.current?.activeRadio)
        if (!here) {
          pushToast(t('settings.saving.notUndoneRadio', { name: what }), 'info', 12000)
        } else if (!stands(heldBy(live, keys, owner), live)) {
          await undoRefusedRef.current()
        } else {
          markDirty()
          undoingRef.current = { keys, stands }
          // At once: what waits for this to end (another radio picked) saves it first.
          if (formRef.current) formRef.current = { ...formRef.current, ...undo.back }
          setForm((prev) => (prev ? { ...prev, ...undo.back } : prev))
          // A limit saves only when told to, and this is the operator telling it.
          if (keys.every(isSafety)) {
            const shown = new Map(keys.map((k) => [k, { name: what, from: to, to: from }]))
            await saving.store({ keys, values: { ...undo.back }, radio: pickedRef.current, wrong: null, shown })
            undoingRef.current = null
          }
        }
      })
      .catch(() => setError(t('settings.save.failed')))
  }


  // Fields saved outside the form (the contest setup, Stop contest…): the form and its baseline both
  // take them, so the form neither shows them as unsaved nor sends its older values back on a Save.
  const adoptSaved = (written: Partial<Settings>) => {
    // At once, not at the next draw: a save starting in between would send the older values back.
    if (formRef.current) formRef.current = { ...formRef.current, ...written }
    setForm((prev) => (prev ? { ...prev, ...written } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...written }
  }

  const stopTurnOff = async (putBack: Partial<Settings>) => {
    const written: Partial<Settings> = { ...putBack, fdActive: false }
    await patchSettings(() => written)
    adoptSaved(written)
    saving.clearLast()
    setOverOffer(null)
    onSaved?.()
  }

  // THE SAVE ITSELF, once every check above has passed (and the checklist, when it was offered, has
  // been answered). `forced` goes to the backend whatever the form held when it loaded (`saveForm`).
  // Shows the backend's words on a refusal, and rejects with them for a caller that shows them too.
  const commitSave = async (next: NonNullable<typeof form>, forced: Partial<Settings> = {}) => {
    setStatus('saving')
    setError(null)
    try {
      // Editing a NON-active radio writes ONLY that radio's CAT/audio/PTT/rotator/native config;
      // the active radio, its flat mirror and station-wide settings are untouched (the backend
      // re-syncs the flat mirror from the still-active radio). No live rig swap.
      const sent = { ...changedSince(savedRef.current, next), ...forced }
      const saved = await persistRadioForm(next, forced)
      // The baseline takes what this save carried, and only that: a change made meanwhile is the next save's.
      if (savedRef.current) {
        const now = saved as unknown as Record<string, unknown>
        savedRef.current = { ...savedRef.current, ...Object.fromEntries(Object.keys(sent).map((k) => [k, now[k]])) }
      }
      if ('osn' in sent) osnStoodRef.current = undefined
      setStatus('saved')
      onSaved?.()
    } catch (err) {
      setStatus('idle')
      if (err === SET_ELSEWHERE) {
        await undoRefusedRef.current()
        throw err
      }
      // Surface the backend's actual message (Tauri rejects with the Err string) — e.g. the
      // dual-radio port-collision rejection tells the operator exactly which ports clash.
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
      setError(msg || t('settings.save.failed'))
      throw msg || t('settings.save.failed')
    } finally {
      undoingRef.current = null
    }
  }

  // The checklist's "Turn off": the Save the operator pressed, with the ticked settings put back
  // (the merge, the export and Unassisted are done by then). The form shows what was put back.
  const turnOffWithChecklist = async (putBack: Partial<Settings>) => {
    if (!form) return
    await saving.send(saving.press(['fdActive']), ({ values }) => commitSave({ ...savedWith(values), ...putBack }, putBack))
    setForm((prev) => (prev ? { ...prev, ...putBack } : prev))
    saving.release(['fdActive'])
    saving.clearLast()
    setOverOffer(null)
  }

  const [openGroups, setGroupOpen] = useOpenGroups()
  // A link or a search that lands on a settled group opens it.
  useEffect(() => {
    const at = openTarget ?? helpTarget?.name ?? ''
    if (/^rig-(?!sharing|more)/.test(at) || at === 'audio' || /^settings\.(rigControl|audio)/.test(at)) setGroupOpen('radio', true)
    else if (at === 'rotator' || at.startsWith('settings.rotator')) setGroupOpen('rotator', true)
  }, [openTarget, resolvedTarget, helpTarget, landing])
  // The names of what is typed and not saved, kept while that is so, for a Nexus that closes, restarts or crashes.
  // After each draw: a change's own name is read off the page it is drawn on.
  const noteId = useId()
  const noted = useRef('')
  useEffect(() => {
    const names = form ? [...new Set([...namesOf(unsentKeys()), ...typedSecrets()])] : []
    if (noted.current === names.join('\n')) return
    noted.current = names.join('\n')
    noteWaiting(names, noteId)
  })
  const leaveRef = useRef(() => {})
  leaveRef.current = () => {
    const open = unsentKeys()
    const kept = [...waitingKeys(), ...saving.refused()].filter((k) => !isAnswering(k) && !(k === 'osn' && osnOnlyOff()))
    const lost = typedSecrets(true)
    sayLost(open.filter((k) => kept.includes(k)), lost)
    // A box still open is being saved now (`useSaving`), and what was pressed is on its way: in the note until the
    // station has answered.
    noteWaiting([...namesOf(open.filter((k) => !kept.includes(k))), ...typedSecrets().filter((n) => !lost.includes(n))], noteId)
  }
  const sayRefusedRef = useRef(sayRefused)
  sayRefusedRef.current = sayRefused
  const savingRef = useRef(saving)
  savingRef.current = saving
  useEffect(() => {
    goneRef.current = false
    return () => {
      // Settings closed with something waiting or refused: it is not sent, and that is said. A box still open is being
      // saved now: what comes back refused is said when it does.
      const said = savingRef.current.refused()
      goneRef.current = true
      leaveRef.current()
      void Promise.all([savingRef.current.settle(), ...[...pressedRef.current].map((p) => p.done)]).then(() => {
        sayRefusedRef.current(savingRef.current.refused().filter((k) => !said.includes(k)))
        noteWaiting([], noteId)
      })
    }
  }, [])
  // ⛔ A wheel over a number box or a list that has the keyboard changes it in some browsers: here it scrolls the page.
  const wheelGuard = useCallback((el: HTMLFormElement | null) => {
    el?.addEventListener(
      'wheel',
      (e) => {
        const at = e.target as Element
        if (at !== document.activeElement || !at.matches('input[type=number], select')) return
        e.preventDefault()
        if (scrollRef.current) scrollRef.current.scrollTop += e.deltaY
      },
      { passive: false },
    )
  }, [])

  if (!form) {
    return (
      <section className="panel settings-panel">
        <div className="panel-header">
          <h2>{t('settings.panel.title')}</h2>
        </div>
        <p className="empty" role="status">{t('settings.panel.loading')}</p>
      </section>
    )
  }

  // Settled unless something calls for the boxes: no radio or no sound card chosen yet, or one that does not answer.
  // A warning about the set-up as it stands is never behind Change either.
  const catCannotKey =
    form.pttMethod === 'cat' && form.rigConn !== 'omnirig' && form.rigConn !== 'icomlan' && NO_CAT_PTT_TRANSCEIVERS.includes(form.rigModel)
  const rotatorBaudWrong = baudForRotator(form.rotatorModel ?? 0, form.rotatorBaud ?? 9600) !== null
  const calledOpen: ApplyGroup[] = [
    ...(form.rigModel === 0 || catCannotKey || (!form.audioIn && !form.audioOut) || flexDaxAudioMissing(form) ||
    // What the station reports is the radio in use's.
    (!editingOtherRadio && (radio?.catOk === false || radio?.audioError))
      ? (['radio'] as const)
      : []),
    ...(rotatorBaudWrong ? (['rotator'] as const) : []),
  ]
  const savingView: SavingView = {
    form,
    saved: savedRef.current ?? form,
    // An OFF of the network on its way needs no Apply.
    waiting: waitingKeys().filter((k) => !(k === 'osn' && osnOnlyOff())),
    storing: osnOnlyOff(),
    shownOf: saving.shownOf,
    status,
    last,
    held: saving.held,
    apply: (g) => void applyGroup(g),
    asksRadio,
    radioName: (form.radios?.length ?? 1) > 1 ? pickedRadioName : null,
    saveSafety: (keys) => void applyKeys(keys.filter((k) => k in SAFETY)),
    putBack,
    undo: () => void undoLast(),
    retry: () => void saving.retry(),
    go: (g) => {
      setTab(APPLY_GROUPS[g].tab)
      setGroupOpen(g, true)
    },
    open: new Set([...openGroups, ...calledOpen]),
    setOpen: setGroupOpen,
  }

  // serial-port options include the current value even if not in the enumerated
  // list (e.g. a port that has since disappeared), so it stays selectable.
  const portOptions = form.serialPort && !serialPorts.includes(form.serialPort)
    ? [form.serialPort, ...serialPorts]
    : serialPorts

  // Rig-model search. Tokens must ALL appear, and both sides are stripped to letters+digits,
  // so "ft847", "ft 847", "yaesu 847" and "1001" all land on the FT-847 — an operator types
  // what is printed on the radio, not our label's punctuation. The number is part of the
  // haystack so a model number typed here finds its rig too.
  const rigSearchKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const rigModelList = showAllRigModels ? allRigModels : rigModels
  const rigFilterTokens = rigFilter.trim().split(/\s+/).map(rigSearchKey).filter(Boolean)
  const rigModelMatches =
    rigFilterTokens.length === 0
      ? rigModelList
      : rigModelList.filter(([num, name]) => {
          const hay = rigSearchKey(`${name}${num}`)
          return rigFilterTokens.every((t) => hay.includes(t))
        })
  // A port filled in by Detect that waits for its model, and the words that say so.
  const modelWanted = detectedPick.wanted(form)
  // The button's own words: a radio that is not in use is saved, not asked.
  const pickThenTest = t('settings.rigControl.detect.pickThenTest', {
    button: editingOtherRadio ? t('settings.saving.apply') : t('settings.saving.applyTest'),
  })
  const nowCat = detectedPick.nowCat(form, savedRef.current?.pttMethod)
  // The chosen rig is never filtered out of its own picker: a <select> whose value matches no
  // option displays the FIRST one instead, so the form would read as a different radio than
  // it holds. Counted separately from the matches, so the announcement stays honest.
  const rigModelOptions =
    rigFilterTokens.length === 0 || rigModelMatches.some(([n]) => n === form.rigModel)
      ? rigModelMatches
      : [...rigModelList.filter(([n]) => n === form.rigModel), ...rigModelMatches]

  // include the current selection even if it's not in the enumerated list
  const audioInOptions = form.audioIn && !audio.input.includes(form.audioIn)
    ? [form.audioIn, ...audio.input]
    : audio.input
  const audioOutOptions = form.audioOut && !audio.output.includes(form.audioOut)
    ? [form.audioOut, ...audio.output]
    : audio.output
  // Headphone-monitor device picker: same enumerated-output list, keeping the
  // saved selection visible even if it's since disappeared.
  const monitorOutOptions = form.monitorDevice && !audio.output.includes(form.monitorDevice)
    ? [form.monitorDevice, ...audio.output]
    : audio.output
  // The computer microphone's picker: the same INPUT list, keeping a saved choice visible.
  const pcMicOptions = form.pcMicDevice && !audio.input.includes(form.pcMicDevice)
    ? [form.pcMicDevice, ...audio.input]
    : audio.input

  // What one option READS. An enumerated device shows its human label; a stored value that is
  // not one of the entries we offer says so — a saved routing can go stale (rig off, USB port
  // moved, ALSA card renumbered) and it used to look exactly like a working choice.
  //
  // ⚠️ IT SAYS "not in the list", NOT "not detected", AND THE DIFFERENCE IS HONESTY. This flag
  // is computed against the list we OFFER — on Linux the PRUNED ALSA hint set (one entry per
  // card, `plughw` preferred, `dmix`/`dsnoop`/`front`/`iec958` dropped). A device is OPENED
  // through cpal, whose enumeration is its own probe-open sweep: a DIFFERENT set, and neither
  // is a subset of the other. So a device that works perfectly but that our pruning does not
  // offer was being told it was missing (proven live: a saved `dsnoop` PCM,
  // offered_in_picker=false, opens_at_runtime=true). We cannot know from here whether a name
  // will open — so we state the thing we do know and leave the verdict to the open, which is
  // already a visible error naming the device.
  //
  // The saved name shows the whitespace a reader cannot see (#425: a stale "USB AUDIO CODEC" beside
  // the device's real "USB AUDIO  CODEC" read as the same entry twice).
  const audioLabel = (name: string, kind: 'input' | 'output') =>
    audio[kind].includes(name)
      ? (audioLabels[kind][name] ?? name)
      : t('settings.audio.device.notInList', { device: showHiddenSpaces(name) })
  // The operator chose a TX device from the list: the station reads the sound card it is on at the
  // Save, even when it is the device already saved (picked away and back), by the "" the form names
  // it with (`tx_card_models_after`, notify_sound.rs). That is how a TX device saved before the
  // card was recorded gets its card recorded.
  const pickTxDevice = (device: string) => {
    update('audioOut', device)
    if (device.trim()) {
      setForm((prev) => (prev ? { ...prev, txCardModels: { ...(prev.txCardModels ?? {}), [device]: '' } } : prev))
    }
  }
  // A saved RX / TX device not in the list, and the ONE offered device that is it but for the number
  // Windows puts in front and the spacing (#425): offered as a button, never switched to.
  // The station's other radios' devices in that direction are never offered: on a two-radio station
  // they are the other radio's codec.
  const useInstead = (key: 'audioIn' | 'audioOut', kind: 'input' | 'output') => {
    const here = editingRadioId ?? form.activeRadio
    const taken = (form.radios ?? []).filter((r) => r.id !== here).map((r) => r[key])
    const twin = renumberedTwin(form[key], audio[kind], taken)
    return twin === null ? null : (
      <button
        type="button"
        className="settings-refresh"
        data-testid={`use-instead-${key}`}
        onClick={() => (key === 'audioOut' ? pickTxDevice(twin) : update(key, twin))}
        title={t('settings.audio.device.useInsteadHint')}
      >
        {t('settings.audio.device.useInstead', {
          device: showHiddenSpaces(audioLabels[kind][twin] ?? twin),
        })}
      </button>
    )
  }

  // Field Day section validity: a non-empty value that isn't a known ARRL/RAC
  // section is flagged inline so it never silently reaches the Cabrillo log.
  // Why native CI-V cannot be offered for THIS radio, or null when it can. Derived rather than
  // inlined so the control and its explanation can never disagree about the condition.
  const civBlocked = nativeCivBlockedReason(form.rigModel, form.rigConn)
  // Does Nexus's own CI-V engine drive this radio here, and so apply its D1/D2/D3? Always on the Icom
  // network connection; over a cable only through the native switch, asked the way the switch asks it
  // (`civBlocked`): never on Network or through OmniRig, where a switch left on does nothing.
  const civAppliesDataMode = form.rigConn === 'icomlan' || (civBlocked === null && !!form.icomNativeCat)
  // A Flex model off the network connection. Only the native PANADAPTER needs Connection: Network
  // (`native_spectrum_kind` serves the Flex stream on the network alone), so on any other
  // connection it shows disabled with a note saying so, rather than vanishing without a word. The
  // native client and DAX audio run on Serial and Network alike, but not on OmniRig, the Icom
  // network connection or TCI (`flex_client_reachable`; `flexClientNotHere` below).
  const flexPanNeedsNetwork = [2036, 23005].includes(form.rigModel) && form.rigConn !== 'network'
  const netRigctlPort = netRigctlSerialPort(form)
  // A Flex model on OmniRig or TCI: those connections hand CAT to another program, and the CAT
  // daemon starts that connection's own driver before it ever asks for the Flex client
  // (`spawn_cat_daemon`), so the client, its DAX audio and its CW/Tune/ATU setting do nothing
  // there. Their switches say so and refuse to turn ON, but one left on still turns OFF.
  const flexClientNotHere =
    [2036, 23005].includes(form.rigModel) && (form.rigConn === 'omnirig' || form.rigConn === 'tci')
  // The contest Contest mode starts, by its sponsor's name: the switch names it wherever it is
  // offered. A blank pick is ARRL Field Day, the contest a blank pick runs.
  const pickedContest = contestName(form.fdEvent?.trim() || 'arrlfd')
  // What the picked contest's exchange and log read, as the engine names them; null while not known.
  const pickSent = [rulesetPreview, pickFacts].find((f) => f?.event === pickedEvent)?.sentSettings ?? null
  // A contest that is not a Field Day and reads the ARRL section (Sweepstakes sends it; the ARRL
  // RTTY Roundup and the ARRL VHF contests head their log with it) gets the section's box under
  // Your station data. Asked of the engine (`sent_settings`), never of a list kept here.
  const pickReadsSection =
    !isFieldDay(form.fdEvent) && (pickSent ?? []).includes('fd_section')

  return (
    <SettingsOpenTarget.Provider value={openTarget}>
    <SettingsHelpAlways.Provider value={always}>
    <SettingsHelpTarget.Provider value={helpTarget}>
    <SettingsLanding.Provider value={landing}>
    <section className="panel settings-panel">
      <div className="panel-header">
        <h2>{t('settings.panel.title')}</h2>
        <span className="settings-sub">{t('settings.panel.subtitle')}</span>
        {/* Search sits in the HEADER, above the rail, because it is the way in that does not
            require guessing which tab something is under — which is the whole failure it exists
            to answer. Picking a result reuses the same deep-link machinery a pointer elsewhere
            in the app uses: it opens the tab, scrolls the section in and expands it if it is a
            collapsed disclosure. */}
        <SettingsSearch
          pages={SETTINGS_TABS}
          // The rules between radios are drawn with two or more.
          absent={(form.radios?.length ?? 1) > 1 ? [] : ['radio-routing']}
          // The ARRL section's one box is in Your station data for a contest that reads it, so a
          // search for it lands there, never on Field Day's card drawn without it.
          place={(hit) =>
            pickReadsSection && hit.section.id === 'field-day' &&
            (SECTION_BOX_KEYWORDS.includes(hit.matched) || hit.matched === t('settings.fieldDay.section.label'))
              ? { ...hit, section: sectionById('contest-station')! }
              : hit
          }
          onPick={(where, help) => {
          // `target`, not `t` — `t` is the catalog lookup, and shadowing it here would make
          // the next translated string added inside this callback silently uncallable.
          const target = resolveTarget(where)
          if (!target) return
          setTab(target.tab)
          const at = target.group ?? target.section ?? null
          setOpenTarget(at)
          // A help text opens the line it stands behind, not the whole section.
          setLanding(at === null ? null : { at, whole: !help })
          setHelpTarget(help ? { name: help } : null)
        }} />
        <span className="settings-build" title={t('settings.panel.build.title')}>
          {t('settings.panel.build', { id: __BUILD_ID__ })}
        </span>
        <button type="button" className="settings-update-btn" onClick={openDonatePage} title={t('support.title')}>
          {t('support.menu')}
        </button>
        <button
          type="button"
          className="settings-update-btn"
          onClick={() => void checkForUpdateManual()}
          title={t('settings.panel.update.title')}
        >
          {t('settings.panel.update.label')}
        </button>
        <SettingsLicenses />
      </div>

      <ContestOverDialog
        offer={overOffer}
        onNotNow={() => {
          setOverOffer(null)
          // The mode was not turned off: its switch shows it on again.
          if (overVia === 'save') putBack(['fdActive'])
        }}
        onTurnOff={overVia === 'stop' ? stopTurnOff : turnOffWithChecklist}
        // Scored from the settings held now: bonus ticks on the Contest screen save at once.
        summaryText={fieldDay ? async () => contestSummaryText(fieldDay, await getSettings(), fieldDay.event) : undefined}
      />
      {setupOpen && (
        <ContestSetupWizard
          // What the form holds and has not saved, for the fields the setup asks: a chip just clicked
          // here is the contest it opens on.
          initial={Object.fromEntries(
            Object.entries(changedSince(savedRef.current, form)).filter(([k]) => SETUP_KEYS.includes(k as keyof Settings)),
          )}
          editCustom={setupEdit}
          onClose={() => {
            setSetupOpen(false)
            setSetupEdit(undefined)
          }}
          onSaved={(written) => {
            adoptSaved(written)
            onSaved?.()
          }}
        />
      )}
      <SettingsSaving.Provider value={savingView}>
      <StationHealthProvider
        saved={savedRef.current}
        radio={radio}
        creds={credsAt === null ? null : { value: creds, at: credsAt }}
        deviceName={(d) => audioLabels.input[d] ?? d}
      >
      <form
        className="settings-form"
        // Nothing here submits: Enter in a box saves that box (`useSaving`).
        onSubmit={(e) => e.preventDefault()}
        ref={wheelGuard}
        {...saving.formEvents}
      >
        <SettingsStatusPane.Provider value={statusOn ? statusEl : null}>
        <SettingsChangedMarks saved={savedRef.current} page={frameRef}>
        <div ref={frameRef} className="settings-frame" data-status={statusOn ? '' : undefined}>
        {/* THE LIST OF PAGES. Contests is always in it (0.17.0 decision): capability, not config, gates pages. */}
        <SettingsRail here={changedOpen ? t('settings.changed.title') : pageName(SETTINGS_TABS.find((x) => x.id === tab)!)}>
          <SettingsPageList pages={SETTINGS_TABS} page={changedOpen ? null : tab} onPick={setTab} waiting={waitingByPage(savingView.waiting)} />
          <ChangedRow open={changedOpen} onOpen={() => setChangedOpen(true)} />
          {/* At the list's foot, so it is one press from every page. It applies at once and is no part of Save. */}
          <label className="settings-toggle settings-help-always" title={t('settings.help.always.title')}>
            <span>{t('settings.help.always.label')}</span>
            <button
              type="button"
              role="switch"
              aria-checked={always}
              className={`toggle${always ? ' on' : ''}`}
              onClick={() => setHelpAlways(!always)}
            >
              <span className="toggle-knob" />
            </button>
          </label>
        </SettingsRail>
        <SettingsSectionList
          scroller={scrollRef}
          tab={changedOpen ? 'changed' : tab}
          onPick={(id) => {
            // Lands as a deep link does, opening a disclosure on the way; a second click on the same place too.
            setOpenTarget(id)
            setLanding({ at: id, whole: false })
            setHelpTarget(null)
          }}
        />
        <div className="settings-scroll" ref={scrollRef}>
          {changedOpen && (
            <ChangedPage
              form={form}
              saved={savedRef.current ?? form}
              replaced={last?.undo?.back ?? null}
              pages={SETTINGS_TABS}
              locked={locked}
              whose={(key) => ((RADIO_FIELDS as string[]).includes(key) ? whose() : null)}
              onPutBack={(values) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, ...values } : prev))
              }}
              onGo={(at) => {
                setTab(tabOf(at))
                setOpenTarget(at)
                setLanding({ at, whole: true })
              }}
            />
          )}
          {!changedOpen && <>
          <PageWasUnder page={tab} />
          {/* For the two "new" experience answers, a tab opens on the sections a first-hour
              operator needs; the rest show their heading only, until Show all (or a search or
              deep link to one of them, which opens that one). */}
          {foldingTab && (
            <div className="settings-fold-note" role="note">
              <span>{t('settings.fold.note')}</span>
              <button
                type="button"
                className="settings-linkbtn"
                onClick={() => setUnfoldedTabs((prev) => new Set(prev).add(tab))}
              >
                {t('settings.fold.showAll')}
              </button>
            </div>
          )}
          {/* THE CARDS: each section a card, flowed into up to three balanced columns (at least
              420 px each) in this one scroller, never broken across two. Deep links and search
              picks scroll a card into view here as they always did. */}
          <div className="settings-cards" ref={setSlots}>
          <SettingsPageContext.Provider value={page}>
          <SettingsSlots />
          {shows('amplifier', 'rotator', 'rig-sharing') && <SettingsPageHead>{editingNote}</SettingsPageHead>}
          {shows('workspace', 'theme', 'colours', 'highlighting', 'waterfall-scopes', 'map-globe', 'windows', 'connect-web') && (
            <SettingsAppearanceTab
              winW={winW}
              windowFit={windowFit}
              scaleShrink={scaleShrink}
              fold={fold}
              onFieldModeChange={onFieldModeChange}
              onNightChange={onNightChange}
              onHighContrastChange={onHighContrastChange}
              onTextSizeChange={onTextSizeChange}
              textSize={textSize}
              fieldMode={fieldMode}
              night={night}
              highContrast={highContrast}
              density={density}
              onDensityChange={onDensityChange}
              locale={locale}
              form={form}
              update={update}
              scaleMode={scaleMode}
              onScaleModeChange={onScaleModeChange}
              scale={scale}
              floorCeil={floorCeil}
              scaleCap={scaleCap}
              onScaleCapChange={onScaleCapChange}
              MAX_STEP={MAX_STEP}
              onScaleShrinkChange={onScaleShrinkChange}
              scaleFitRule={scaleFitRule}
              onScaleFitRuleChange={onScaleFitRuleChange}
              layout={layout}
              updateNum={updateNum}
              onLocalClockChange={onLocalClockChange}
              localClock={localClock}
              txMeterStyle={txMeterStyle}
              onResetLayout={onResetLayout}
              theme={theme}
              onThemeChange={onThemeChange}
              skin={skin}
              onSkinChange={onSkinChange}
              nightGridKnown={nightGridKnown}
              palette={palette}
              onPaletteChange={onPaletteChange}
              paintedTheme={paintedTheme}
              logbookGlobe={logbookGlobe}
              setLogbookGlobe={setLogbookGlobe}
              reopenWindows={reopenWindows}
              setReopenWindows={setReopenWindows}
              updateBool={updateBool}
              markDirty={markDirty}
              setForm={setForm}
              connectWeb={connectWeb}
            />
          )}

          {shows('features', 'app-updates', 'about-nexus') && (
            <SettingsFeatures
              setForm={setForm}
              savedRef={savedRef}
              onSaved={onSaved}
              features={features}
              fold={fold}
              cards={cards}
              onRerunWizard={onRerunWizard}
              form={form}
            />
          )}

          {/* ---- Open Spotting Network (components/OsnSettings.tsx): both switches are form fields ---- */}
          {shows('open-spotting-network') && (
          <SettingsSection id="open-spotting-network" {...fold('open-spotting-network')}>
            <legend>{t('osn.settings.legend')}</legend>
            <OsnSettingsSection
              onOpenStation={() => setTab('station')}
              locked={locked('osn')}
              setAtStation={setAtStation('osn')}
              value={form.osn}
              saved={osnStoodRef.current ?? savedRef.current?.osn}
              heardChoice={osnHeardChoice}
              onHeardChoice={setOsnHeardChoice}
              onTurn={(osn) => {
                const off = osnTurnedOff(osn, form.osn, savedRef.current?.osn)
                if (off.length > 0) osnOff(osn, off)
              }}
              onFiguresChoice={setOsnFiguresChoice}
              onChange={(osn) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, osn } : prev))
              }}
            />
          </SettingsSection>
          )}

          {shows('start-at-sign-in', 'this-computer', 'performance', 'data-folder', 'shared-log', 'configurations') && (
            <SettingsThisComputer
              dataFolderPath={dataFolderPath}
              setDataFolderNote={setDataFolderNote}
              setDataFolderInfo={setDataFolderInfo}
              setDataFolderPath={setDataFolderPath}
              setLaunchAtLoginError={setLaunchAtLoginError}
              setForm={setForm}
              savedRef={savedRef}
              onSaved={onSaved}
              fold={fold}
              form={form}
              launchAtLoginError={launchAtLoginError}
              driving={driving}
              onMotionChange={onMotionChange}
              motion={motion}
              dataFolder={dataFolder}
              dataFolderNote={dataFolderNote}
              inTheWay={inTheWay}
              setInTheWay={setInTheWay}
              appearanceNow={appearanceNow}
              backupFileRef={backupFileRef}
              onRestoreBackup={onRestoreBackup}
              handleResetConfig={handleResetConfig}
            />
          )}

          {/* ---- My station, the front page ---- */}
          {tab === 'home' && (
          <SettingsHomeTab onLand={landFromHome} />
          )}

          {/* ---- Operator & radio ---- */}
          {tab === 'station' && (
          <SettingsStation
            locked={locked}
            setAtStation={setAtStation}
            form={form}
            error={error}
            bandPlan={bandPlan}
            onUpdate={update}
            onSetFreq={setFreq}
            onSetExperience={handleSetExperience}
            onStationProfilesChanged={handleStationProfilesChanged}
            callWaits={stationProfileLocked}
          />
          )}

          {tab === 'remote' && (
            <SettingsRemoteTab
              fold={fold}
              locked={locked}
              form={form}
              updateBool={updateBool}
              setAtStation={setAtStation}
            />
          )}

          {/* ---- Rig control ---- */}
          {tab === 'radio' && (
          <>
          {/* Dual-radio roster (P2). Always shown — the "+ Add radio" button is the discovery
              affordance a single-radio operator sees; the per-radio list + band coverage only
              matter once there's a 2nd radio. */}
          <SettingsSection id="radios" {...fold('radios')}>
            <legend>{t('settings.radios.legend')}</legend>
            <div className="radios-manager">
              {(form.radios ?? []).map((r) => {
                const isActive = r.id === form.activeRadio
                const isEditing = r.id === pickedId
                const multi = (form.radios?.length ?? 1) > 1
                return (
                  <div
                    key={r.id}
                    className={`radio-card${isActive ? ' active' : ''}${isEditing ? ' editing' : ''}`}
                  >
                    <div className="radio-card-head">
                      <input
                        className="settings-input radio-name-input"
                        type="text"
                        // No room for a visible label in the card's head: the name says what the box is.
                        aria-label={t('settings.radios.name.aria')}
                        defaultValue={r.name}
                        placeholder={t('settings.radios.name.placeholder')}
                        onBlur={(e) => {
                          const v = e.target.value.trim()
                          if (v && v !== r.name) handleRenameRadio(r.id, v)
                        }}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {isActive && (
                        <span
                          className="radio-active-badge"
                          title={t('settings.radios.active.title')}
                        >
                          {t('settings.radios.active.badge')}
                        </span>
                      )}
                      {!r.enabled && (
                        <span
                          className="radio-disabled-badge"
                          title={t('settings.radios.disabled.title')}
                        >
                          {t('settings.radios.disabled.badge')}
                        </span>
                      )}
                      {isEditing && multi && (
                        <span
                          className="radio-editing-badge"
                          title={t('settings.radios.editing.title')}
                        >
                          {t('settings.radios.editing.badge')}
                        </span>
                      )}
                      {/* Also on the radio in use while none was picked by id. */}
                      {r.id !== editingRadioId && (
                        <button
                          type="button"
                          className="settings-refresh"
                          onClick={() => handleConfigureRadio(r.id)}
                          title={t('settings.radios.edit.title')}
                        >
                          {t('settings.radios.edit.action')}
                        </button>
                      )}
                      {!isActive && (
                        // A disabled radio is enabled first, so its port is never opened by a click here.
                        <button disabled={!r.enabled}
                          type="button"
                          className="settings-refresh"
                          onClick={() => handleMakeActive(r.id)}
                          title={
                            r.enabled
                              ? t('settings.radios.makeActive.title')
                              : t('settings.radios.makeActive.title.disabled')
                          }
                        >
                          {t('settings.radios.makeActive.action')}
                        </button>
                      )}
                      {multi && (
                        // Disabled on the operating radio's card for Remove's reason below.
                        <button
                          type="button"
                          className="settings-refresh"
                          onClick={() => handleRadioEnabled(r.id, !r.enabled)}
                          disabled={isActive && r.enabled}
                          title={
                            !r.enabled
                              ? t('settings.radios.enable.title')
                              : isActive
                                ? t('settings.radios.disable.title.blocked')
                                : t('settings.radios.disable.title')
                          }
                        >
                          {r.enabled
                            ? t('settings.radios.disable.action')
                            : t('settings.radios.enable.action')}
                        </button>
                      )}
                      {multi && (
                        // Rendered DISABLED on the active card, never absent: a missing button
                        // reads as a bug ("the 9700 won't delete" — Mac field report,
                        // 2026-08-17), a disabled one with a title teaches the rule.
                        <button
                          type="button"
                          className="settings-refresh danger"
                          onClick={() => handleRemoveRadio(r.id)}
                          disabled={isActive}
                          title={
                            isActive
                              ? t('settings.radios.remove.title.blocked')
                              : t('settings.radios.remove.title')
                          }
                        >
                          {t('settings.radios.remove.action')}
                        </button>
                      )}
                    </div>
                    {/* ⚠️ THREE ADDRESSES, ALL UNLABELLED (2026-08-17 Flex audit, wave-1 #57). A
                        network Flex has a CAT address (the PC running SmartSDR CAT), a radio
                        address (the rig's own :4992, for the native panadapter/DAX) and the local
                        CAT-helper port — and this row printed two of them as bare numbers with
                        nothing saying which was which. Naming them costs one word each; the row
                        keeps its shape, so no pane sizing is involved. */}
                    {/* ONE sentence, four holes. Every value in it is a TOKEN — a Hamlib
                        model name, OmniRig's own slot name, a COM port or host:port, the OS's
                        sound-device name, a TCP port — and only the labels between them are
                        prose, which is why they cannot be four separate fragments. */}
                    <div className="radio-card-meta">
                      {t('settings.radios.card.meta', {
                        rig:
                          r.rigConn === 'omnirig'
                            ? t('settings.radios.card.omnirig')
                            : r.rigModelName && r.rigModelName !== 'None / VOX'
                              ? r.rigModelName
                              : t('settings.radios.card.noModel'),
                        cat:
                          r.rigConn === 'omnirig'
                            ? `OmniRig ${OMNIRIG_SLOTS[r.omnirigSlot === 2 ? 2 : 1]}`
                            : r.rigConn === 'network'
                              ? r.rigAddr || t('settings.radios.card.noAddress')
                              : r.rigConn === 'icomlan'
                                ? r.icomLanHost || t('settings.radios.card.noAddress')
                                : r.rigConn === 'tci'
                                  ? `${r.tciHost || TCI_DEFAULT_HOST}:${r.tciPort ?? TCI_DEFAULT_PORT}`
                                  : r.serialPort || t('settings.radios.card.noPort'),
                        flex:
                          (r.flexRadioIp ?? '').trim() !== ''
                            ? t('settings.radios.card.meta.flex', { ip: r.flexRadioIp ?? '' })
                            : '',
                        audio: r.audioIn
                          ? (audioLabels.input[r.audioIn] ?? r.audioIn)
                          : t('settings.radios.card.audioDefault'),
                        port: r.rigctldPort,
                      })}
                    </div>
                    {/* What the routing sends to this radio, in plain words: the same tiers the
                        engine decides by (describeRouting.ts). Only with two radios or more. */}
                    {multi && (
                      <div className="radio-card-routes settings-hint">
                        {t('settings.radios.routes.lead', {
                          list: routeListText(describeRadioRouting(form, r.id)),
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="radios-actions">
              <button type="button" className="settings-refresh" onClick={handleAddRadio}>
                {t('settings.radios.add.action')}
              </button>
              {(form.radios?.length ?? 1) > 1 && (
                <button
                  type="button"
                  className="settings-refresh radios-setup-open"
                  title={t('settings.radios.setup.title')}
                  onClick={openRadioSetup}
                >
                  {t('settings.radios.setup.action')}
                </button>
              )}
              <Help k={['settings.radios.hint.multi', 'settings.radios.selectedRadio', 'settings.radios.hint.single']}>
                {(form.radios?.length ?? 1) > 1
                  ? t('settings.radios.hint.multi', {
                      name:
                        form.radios?.find((r) => r.id === pickedId)?.name ??
                        t('settings.radios.selectedRadio'),
                    })
                  : t('settings.radios.hint.single')}
              </Help>
            </div>
            {/* Rarely touched, and long: the bands of the radio picked above, and the rules between the radios. */}
            {(form.radios?.length ?? 1) > 1 && (
              <SettingsGroup id="radio-routing" title={t('settings.radios.routing.title')} defaultOpen={false}>
              <div className="routing-rules">
                {(() => {
                  const r = form.radios?.find((x) => x.id === pickedId)
                  return r && (
                    <div className="radio-band-coverage">
                      <span className="settings-label">{r.name}</span>
                      <span className="settings-hint">{t('settings.radios.bands.hint')}</span>
                <div className="band-chip-row">
                  {FREQ_BANDS.map((b) => {
                    const on = r.bands.includes(b)
                    return (
                      <button
                        key={b}
                        type="button"
                        className={`band-chip${on ? ' on' : ''}`}
                        aria-pressed={on}
                        onClick={() => handleToggleRadioBand(r.id, b)}
                      >
                        {b}
                      </button>
                    )
                  })}
                </div>
                    </div>
                  )
                })()}
                <Help k="settings.routing.intro" tags={{ b: <strong /> }} />
                {/* The whole table in plain words, one line per radio, above the rules. */}
                <ul className="routing-plain" aria-label={t('settings.routing.plain.aria')}>
                  {(form.radios ?? []).map((r) => (
                    <li key={r.id} className="settings-hint">
                      {t('settings.routing.plain.line', {
                        radio: r.name,
                        list: routeListText(describeRadioRouting(form, r.id)),
                      })}
                    </li>
                  ))}
                </ul>
                {(form.routingRules ?? []).length === 0 && (
                  <p className="settings-note">{t('settings.routing.empty')}</p>
                )}
                {(form.routingRules ?? []).map((rule, i) => (
                  <div className="routing-rule" key={i}>
                    <div className="routing-rule-head">
                      <span className="routing-rule-n">{i + 1}.</span>
                      {/* 'satellite' is a CONTEXT designation, not a sixth mode class: it rides
                          the same dropdown (that is where the operator looks for it) but is
                          stored as `context` with the mode cleared. A satellite rule is matched
                          only by transponder picks, at a tier above the mode rules. */}
                      <select
                        className="settings-input"
                        value={rule.context === 'satellite' ? 'satellite' : (rule.mode ?? '')}
                        onChange={(e) =>
                          handlePatchRule(
                            i,
                            e.target.value === 'satellite'
                              ? { mode: null, context: 'satellite' }
                              : {
                                  mode:
                                    e.target.value === '' ? null : (e.target.value as RouteMode),
                                  context: null,
                                },
                          )
                        }
                        aria-label={t('settings.routing.rule.mode.aria', { n: i + 1 })}
                      >
                        <option value="">{t('settings.routing.rule.mode.any')}</option>
                        {ROUTE_MODES.map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                        <option value="satellite" title={t('settings.routing.rule.satellite.title')}>
                          {t('settings.routing.rule.satellite')}
                        </option>
                      </select>
                      <span className="routing-rule-arrow">→</span>
                      <select
                        className="settings-input"
                        value={rule.radio}
                        onChange={(e) => handlePatchRule(i, { radio: Number(e.target.value) })}
                        aria-label={t('settings.routing.rule.radio.aria', { n: i + 1 })}
                      >
                        {(form.radios ?? []).map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={() => handleMoveRule(i, -1)}
                        disabled={i === 0}
                        title={t('settings.routing.rule.up.title')}
                        aria-label={t('settings.routing.rule.up.aria', { n: i + 1 })}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={() => handleMoveRule(i, 1)}
                        disabled={i === (form.routingRules?.length ?? 0) - 1}
                        title={t('settings.routing.rule.down.title')}
                        aria-label={t('settings.routing.rule.down.aria', { n: i + 1 })}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="settings-refresh danger"
                        onClick={() => handleRemoveRule(i)}
                        aria-label={t('settings.routing.rule.remove.aria', { n: i + 1 })}
                      >
                        ✕
                      </button>
                    </div>
                    <div className="band-chip-row">
                      {FREQ_BANDS.map((b) => {
                        const on = rule.bands.includes(b)
                        return (
                          <button
                            key={b}
                            type="button"
                            className={`band-chip${on ? ' on' : ''}`}
                            aria-pressed={on}
                            onClick={() => handleToggleRuleBand(i, b)}
                          >
                            {b}
                          </button>
                        )
                      })}
                    </div>
                    <span className="settings-hint">
                      {t('settings.routing.rule.summary', {
                        bands:
                          rule.bands.length === 0
                            ? t('settings.routing.rule.summary.anyBand')
                            : rule.bands.join(', '),
                        mode:
                          rule.context === 'satellite'
                            ? t('settings.routing.rule.satellite')
                            : rule.mode
                              ? ROUTE_MODE_LABEL[rule.mode]
                              : t('settings.routing.rule.summary.anyMode'),
                        radio:
                          form.radios?.find((r) => r.id === rule.radio)?.name ??
                          t('settings.routing.rule.summary.radio', { id: rule.radio }),
                      })}
                    </span>
                  </div>
                ))}
                <div className="radios-actions">
                  <button type="button" className="settings-refresh" onClick={handleAddRule}>
                    {t('settings.routing.add.action')}
                  </button>
                  <label className="settings-input-row routing-default">
                    <span className="settings-label">{t('settings.routing.default.label')}</span>
                    <select
                      className="settings-input"
                      value={form.defaultRadio ?? ''}
                      onChange={(e) =>
                        handleSetDefaultRadio(e.target.value === '' ? null : Number(e.target.value))
                      }
                      aria-label={t('settings.routing.default.aria')}
                    >
                      <option value="">{t('settings.routing.default.stay')}</option>
                      {(form.radios ?? []).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {/* What the screen says when the routing switches radio by itself. */}
                <label className="settings-input-row routing-policy">
                  <span className="settings-label">{t('settings.routing.policy.label')}</span>
                  <select
                    className="settings-input"
                    value={form.radioSwitchPolicy ?? 'act'}
                    onChange={(e) => handleSetSwitchPolicy(e.target.value as RadioSwitchPolicy)}
                    aria-label={t('settings.routing.policy.label')}
                  >
                    <option value="tell">{t('settings.routing.policy.tell')}</option>
                    <option value="act">{t('settings.routing.policy.act')}</option>
                  </select>
                </label>
                <span className="settings-hint routing-policy-hint">{t('settings.routing.policy.hint')}</span>
                {/* Test affordance: check the table without QSYing a rig. Answered by the same
                    resolver the radio loop uses, so it can't drift from real behavior. */}
                <div className="routing-test">
                  <span className="settings-label">{t('settings.routing.test.label')}</span>
                  <div className="settings-input-row">
                    <select
                      className="settings-input"
                      value={routeTest.band}
                      onChange={(e) => runRouteTest(e.target.value, routeTest.mode)}
                      aria-label={t('settings.routing.test.band.aria')}
                    >
                      {FREQ_BANDS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    <select
                      className="settings-input"
                      value={routeTest.mode}
                      onChange={(e) => runRouteTest(routeTest.band, e.target.value as RouteMode)}
                      aria-label={t('settings.routing.test.mode.aria')}
                    >
                      {ROUTE_MODES.map(([v, label]) => (
                        <option key={v} value={v}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => runRouteTest(routeTest.band, routeTest.mode)}
                    >
                      {t('settings.routing.test.action')}
                    </button>
                  </div>
                  {routeTestResult && (
                    <p className="settings-note routing-test-result">
                      <T
                        k="settings.routing.test.result"
                        tags={{ b: <strong /> }}
                        vals={{
                          band: routeTest.band,
                          mode: ROUTE_MODE_LABEL[routeTest.mode],
                          radio: routeTestResult,
                        }}
                      />
                    </p>
                  )}
                </div>
              </div>
              </SettingsGroup>
            )}
            {(form.radios?.length ?? 1) > 1 && (
              <SettingsField className="settings-field settings-simul-radios">
                <span className="settings-label">{t('settings.radios.simultaneous.aria')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.simultaneousRadios}
                    onChange={(e) => updateBool('simultaneousRadios', e.target.checked)}
                    aria-label={t('settings.radios.simultaneous.aria')}
                  />
                  <Help k="settings.radios.simultaneous.hint" tags={{ b: <strong /> }} />
                </span>
              </SettingsField>
            )}
            {/* Setup health (Test CAT, Prove TX) and the wizard's re-entry, of the radio in use: in the status column from
                lg, under the radios below it (StatusSlot draws them once, either way, with the same handlers). */}
          <StatusSlot>
          <SetupHealth
            radio={radio}
            catResult={catResult}
            onProveTx={onProveTx}
            // In-panel navigation: the same mechanism a deep link from elsewhere in the app uses.
            onGoTo={goTo}
          />
          {/* The wizard re-entry, ON THE RADIO TAB — its only home used to be a text link
              buried in a hint on the Appearance tab (operator, 2026-08-09: "there is no
              features tab"), which is not where anyone looks to redo setup. The Appearance
              link stays for the profile-chip context; this button is the discoverable one. */}
          {onRerunWizard && (
            <SettingsField as="div">
              <button type="button" className="settings-linkbtn" onClick={onRerunWizard}>
                Re-run setup wizard…
              </button>
              <Help id="rerun-setup">
                The guided setup — detect the radio, test CAT, pair audio. It edits in place;
                nothing is lost by re-running it.
              </Help>
            </SettingsField>
          )}
          </StatusSlot>
          </SettingsSection>
          {radioSetup && (
            <RadioSetupWizard
              settings={radioSetup}
              bands={FREQ_BANDS}
              onClose={() => setRadioSetup(null)}
              onFinished={(plan, complete) => {
                // The switch choice is form state with its own writer (as handleSetSwitchPolicy keeps
                // it); the roster and the routing come back through reloadRadios — also after a
                // Finish refused partway, so the rule editor never writes the old rules back over
                // what did land. The policy is written last, so only a complete Finish wrote it.
                const policy = complete ? plan.policy : undefined
                if (policy) {
                  setForm((prev) => (prev ? { ...prev, radioSwitchPolicy: policy } : prev))
                  if (savedRef.current) savedRef.current = { ...savedRef.current, radioSwitchPolicy: policy }
                }
                reloadRadios()
                if (plan.radios.length) adoptStoredRadioFields()
              }}
            />
          )}
          <SettingsSection id="profiles" {...fold('profiles')}>
            <legend>{t('settings.profiles.legend')}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.profiles.list.label')}</span>
                <div className="settings-input-row">
                  <select
                    className="settings-input"
                    value={selectedProfile}
                    onChange={(e) => setSelectedProfile(e.target.value)}
                  >
                    <option value="">{t('settings.profiles.list.none')}</option>
                    {profiles.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={handleLoadProfile}
                    disabled={!selectedProfile}
                    title={t('settings.profiles.load.title')}
                  >
                    {t('settings.profiles.load.action')}
                  </button>
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={handleDeleteProfile}
                    disabled={!selectedProfile}
                  >
                    {t('settings.profiles.delete.action')}
                  </button>
                </div>
                <Help k="settings.profiles.list.hint" />
              </SettingsField>

              <SettingsField>
                <span className="settings-label">{t('settings.profiles.save.label')}</span>
                <div className="settings-input-row">
                  <input
                    className="settings-input"
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={handleSaveProfile}
                    disabled={!newProfileName.trim()}
                  >
                    {t('settings.profiles.save.action')}
                  </button>
                </div>
                <Help k="settings.profiles.save.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

          <SettingsSection id="rig-control" {...fold('rig-control')}>
            <legend>{t('settings.rigControl.legend')} {whose()}</legend>
            {editingNote}
            <div className="settings-grid">
              {/* Settled, the connection and the sound cards are these two lines with one Change; the boxes of both stay on
                  the page, hidden, here and in Audio below. */}
              <SettledLine
                group="radio"
                values={(inUse) => [
                  inUse.rigModel === 0 ? '' : (inUse.rigModelName ?? '').trim() || String(inUse.rigModel),
                  RIG_CONN_WORDS[inUse.rigConn] ? t(RIG_CONN_WORDS[inUse.rigConn]) : inUse.rigConn,
                  inUse.rigConn === 'network' ? inUse.rigAddr : inUse.rigConn === 'icomlan' ? inUse.icomLanHost : inUse.rigConn === 'tci' ? inUse.tciHost : inUse.rigConn === 'omnirig' ? '' : inUse.serialPort,
                  inUse.rigConn === 'serial' && inUse.baud ? String(inUse.baud) : '',
                  t(PTT_METHODS.find((m) => m.value === inUse.pttMethod)?.labelKey ?? 'settings.saving.none'),
                ]}
                more={(inUse) => t('settings.saving.soundLine', {
                  input: inUse.audioIn ? audioLabel(inUse.audioIn, 'input') : t('settings.audio.device.systemDefault'),
                  output: inUse.audioOut ? audioLabel(inUse.audioOut, 'output') : t('settings.audio.device.systemDefault'),
                })}
              />
              <Waits group="radio">
              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.ptt.label')}</span>
                <select disabled={locked('pttMethod')} data-setting="pttMethod"
                  className="settings-input"
                  value={form.pttMethod}
                  onChange={(e) => update('pttMethod', e.target.value)}
                >
                  {PTT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {t(m.labelKey)}
                    </option>
                  ))}
                </select>
                {setAtStation('pttMethod')}
                <Help k="settings.rigControl.ptt.hint" />
                {/* A radio Hamlib cannot key over CAT, as you look and whatever the method: the
                    setup wizard's sentence under its keying choice. Not over OmniRig (its own rig
                    file keys the radio) or the Icom network connection, as checkRigForm's
                    save-time warning is not. */}
                {form.rigConn !== 'omnirig' && form.rigConn !== 'icomlan' &&
                  NO_CAT_PTT_TRANSCEIVERS.includes(form.rigModel) && (
                    <span className="settings-hint">{t('settings.rigControl.ptt.noCatPtt')}</span>
                  )}
              </SettingsField>


              {(form.pttMethod === 'rts' || form.pttMethod === 'dtr') && (
                <SettingsField>
                  <span className="settings-label">
                    {t('settings.rigControl.pttPort.label')}
                  </span>
                  <input disabled={locked('pttSerialPort')} data-setting="pttSerialPort"
                    className="settings-input"
                    list="serial-port-list"
                    value={form.pttSerialPort}
                    placeholder={t('settings.rigControl.pttPort.placeholder')}
                    onChange={(e) => update('pttSerialPort', e.target.value)}
                  />
                  {setAtStation('pttSerialPort')}
                  <Help k="settings.rigControl.pttPort.hint" tags={{ b: <strong /> }} />
                </SettingsField>
              )}

              <label className="settings-field">
                <span className="settings-label">{t('settings.rigControl.catRts.label')}</span>
                <span className="settings-input-row">
                  <input disabled={locked('catRtsKeysPtt')} data-setting="catRtsKeysPtt"
                    type="checkbox"
                    checked={form.catRtsKeysPtt ?? false}
                    onChange={(e) => updateBool('catRtsKeysPtt', e.target.checked)}
                  />
                </span>
                {setAtStation('catRtsKeysPtt')}
                {pickedRadio()}
                <span className="settings-hint">
                  <T k="settings.rigControl.catRts.hint" tags={{ b: <strong /> }} />
                </span>
              </label>

              </Waits>
              <SettingsField as="div">
                <span className="settings-label">{t('settings.rigControl.detect.label')}</span>
                <div className="settings-input-row">
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={onDetectRigs}
                    disabled={detecting}
                  >
                    {detecting
                      ? t('settings.rigControl.detect.scanning')
                      : t('settings.rigControl.detect.action')}
                  </button>
                </div>
                {(detected.length > 0 || detectedFlex.length > 0) && (
                  <ul className="rig-detect-list">
                    {detectedFlex.map((f, i) => (
                      <li className="rig-detect" key={`flex-${f.ip}-${i}`}>
                        <div className="rig-detect-main">
                          <span className="rig-detect-name">
                            {/* Model + the nickname its owner gave it: both tokens, assembled
                                here so the sentence carries ONE hole. */}
                            {t('settings.rigControl.detect.flex.name', {
                              radio: `${f.model}${f.nickname ? ` “${f.nickname}”` : ''}`,
                            })}
                          </span>
                          <span className="rig-detect-meta">
                            {t('settings.rigControl.detect.flex.meta', { ip: f.ip })}
                          </span>
                        </div>
                        <button type="button" className="settings-save" onClick={() => applyDetectedFlex(f)}>
                          {t('settings.rigControl.detect.use')}
                        </button>
                      </li>
                    ))}
                    {detectedRows(detected).map((r, i) => (
                      <li className="rig-detect" key={`${r.portName}-${i}`}>
                        <div className="rig-detect-main">
                          <span className="rig-detect-name">
                            {detectedName(r)}
                          </span>
                          <span className="rig-detect-meta">
                            {/* A radio with two ports is one row that says which is which. */}
                            {detectedPair(r) ?? r.portName} · {r.chip}
                            {detectedPair(r) ? '' : detectedSide(r)}
                          </span>
                          {detectedSound(r, audioLabels.input) && (
                            <span className="rig-detect-interface">{detectedSound(r, audioLabels.input)}</span>
                          )}
                          {/* A recognised interface is a CABLE, not a radio. Say so plainly and
                              tell the operator what is still theirs to choose — the rig — rather
                              than showing the generic "couldn't identify the model" warning,
                              which reads as a failure when nothing actually went wrong. */}
                          {r.interfaceName && (
                            <span className="rig-detect-interface">
                              {/* `interfaceNote` is the backend's own sentence — interpolated
                                  as a VALUE, translated in phase 3, never here. */}
                              <T
                                k="settings.rigControl.detect.interface"
                                tags={{ em: <em /> }}
                                vals={{ note: r.interfaceNote ?? '' }}
                              />
                            </span>
                          )}
                          {isLikeness(r) ? (
                            <span className="rig-detect-interface">
                              {t('settings.rigControl.detect.looksLike.hint')}
                            </span>
                          ) : null}
                          {!r.suggestedModel && !r.interfaceName && offersCat(r) && !isLikeness(r) && (
                            <span className="rig-detect-nomodel">
                              <T k="settings.rigControl.detect.noModel" tags={{ em: <em /> }} />
                            </span>
                          )}
                          {r.driverNote && !r.driverBundled && (
                            <span className="rig-detect-driver">
                              {r.driverNote}
                              {r.driverUrl && (
                                <>
                                  {' '}
                                  <a href={r.driverUrl} target="_blank" rel="noreferrer">
                                    {t('settings.rigControl.detect.driverLink')}
                                  </a>
                                </>
                              )}
                            </span>
                          )}
                        </div>
                        {/* A second port never answers CAT, so it is not offered. */}
                        {offersCat(r) && (
                          <button type="button" className="settings-save" onClick={() => applyDetectedRig(r)}>
                            {t('settings.rigControl.detect.use')}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <CopyUsbDetails rigs={detected} buttonClass="settings-refresh" hintClass="settings-hint" />
                <Help k="settings.rigControl.detect.hint" />
                <QuietUsbDevices />
              </SettingsField>

              <Waits group="radio">
              {/* No model to pick on TCI: the SDR program drives whatever radio it runs, and the
                  radio keeps TCI's own number (`selectConn`), which no entry here could show. */}
              {form.rigConn !== 'tci' && (
              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.rigModel.label')}</span>
                {/* Type-to-find. It sits BEFORE the select, so it is what the wrapping label
                    now targets — hence the explicit aria-label on the select below, which
                    also fixes the name it used to get (the whole label's text, hints and
                    all). See the `rigFilter` note above for why this is not a datalist. */}
                <input
                  className="settings-input"
                  type="text"
                  value={rigFilter}
                  placeholder={t('settings.rigControl.rigModel.filter.placeholder')}
                  onChange={(e) => setRigFilter(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={t('settings.rigControl.rigModel.filter.aria')}
                />
                {/* Mounted unconditionally and EMPTY until there is something to say: a live
                    region added to the DOM at the same moment as its first content is a
                    coin-flip with a screen reader — the AT registers regions it can already
                    see. Sighted operators watch the list shrink; this is the same fact, said. */}
                <span className="settings-hint" role="status">
                  {rigFilterTokens.length === 0
                    ? ''
                    : rigModelMatches.length === 0
                      ? t('settings.rigControl.rigModel.filter.none')
                      : t('settings.rigControl.rigModel.filter.count', {
                          count: rigModelMatches.length,
                        })}
                </span>
                <div className="settings-input-row">
                  <select
                    ref={rigModelRef}
                    className="settings-input"
                    value={String(form.rigModel)}
                    onChange={(e) => selectRig(Number(e.target.value))}
                    aria-label={t('settings.rigControl.rigModel.label')}
                  >
                    <option value="0">{t('settings.rigControl.rigModel.none')}</option>
                    {rigModelOptions.map(([num, name]) => (
                      <option key={num} value={String(num)}>
                        {name} ({num})
                      </option>
                    ))}
                  </select>
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    placeholder={t('settings.rigControl.rigModel.number.placeholder')}
                    onChange={(e) => {
                      const raw = e.target.value
                      const n = Number(raw)
                      if (raw.trim() !== '' && Number.isInteger(n) && n >= 0) {
                        markDirty()
                        setForm((prev) =>
                          prev ? { ...prev, rigModel: n, rigModelName: findRigModelName(n) } : prev,
                        )
                      }
                    }}
                    aria-label={t('settings.rigControl.rigModel.number.aria')}
                  />
                </div>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={showAllRigModels}
                    onChange={(e) => onToggleShowAllRigModels(e.target.checked)}
                    aria-label={t('settings.rigControl.rigModel.showAll.aria')}
                  />
                  <span className="settings-hint">
                    {t('settings.rigControl.rigModel.showAll.hint', {
                      loading: allRigModelsLoading
                        ? t('settings.rigControl.rigModel.showAll.loading')
                        : '',
                    })}
                  </span>
                </span>
                <Help k="settings.rigControl.rigModel.hint" />
              </SettingsField>
              )}

              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.conn.label')}</span>
                <select
                  className="settings-input"
                  value={form.rigConn || 'serial'}
                  onChange={(e) => selectConn(e.target.value)}
                >
                  <option value="serial">{t('settings.rigControl.conn.serial')}</option>
                  <option value="network">{t('settings.rigControl.conn.network')}</option>
                  {/* Offered on every platform and DISABLED off Windows, rather than hidden:
                      OmniRig is named in the docs and in half the Windows logging ecosystem, so
                      a mac/Linux operator who goes looking for it must find the answer here
                      instead of concluding the build is broken. */}
                  <option value="omnirig" disabled={omnirigChoiceFor(IS_WINDOWS).disabled}>
                    {omnirigChoiceFor(IS_WINDOWS).label}
                  </option>
                  {/* Offered only for the six Icoms with a network server built in, and kept while
                      chosen so the select always shows its own value; Detect never picks it, and a
                      new profile starts on Serial. */}
                  {(ICOM_LAN_MODELS.includes(form.rigModel) || form.rigConn === 'icomlan') && (
                    <option value="icomlan">{t('settings.rigControl.conn.icomlan')}</option>
                  )}
                  {/* Offered for every radio: TCI serves whatever radio the SDR program runs. */}
                  <option value="tci">{t('settings.rigControl.conn.tci')}</option>
                </select>
                <Help k="settings.rigControl.conn.hint" tags={{ b: <strong /> }} />
                {netRigctlPort !== null && (
                  <span className="settings-hint" role="status">
                    {t('settings.radio.check.netRigctlPort', { port: netRigctlPort })}
                  </span>
                )}
                <Help k={['settings.rigControl.conn.omnirig.hint', 'settings.rigControl.conn.omnirig.unavailable.why', 'settings.rigControl.conn.omnirig.install']} stays={omnirigChoiceFor(IS_WINDOWS).disabled}>
                  <T
                    k="settings.rigControl.conn.omnirig.hint"
                    tags={{ b: <strong />, em: <em /> }}
                    vals={{
                      availability: omnirigChoiceFor(IS_WINDOWS).disabled
                        ? t('settings.rigControl.conn.omnirig.unavailable.why')
                        : t('settings.rigControl.conn.omnirig.install'),
                    }}
                  />
                </Help>
              </SettingsField>

              {form.rigConn === 'omnirig' && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.omnirig.label')}</span>
                  <select
                    className="settings-input"
                    value={String(form.omnirigSlot || 1)}
                    onChange={(e) => updateNum('omnirigSlot', Number(e.target.value))}
                    aria-label={t('settings.rigControl.omnirig.aria')}
                  >
                    {/* ⚠️ NOT PROSE. These are the labels OmniRig's OWN window puts on its two
                        slots; they are how the operator matches this picker to that window, so
                        they read the same in every language. */}
                    <option value="1">{OMNIRIG_SLOTS[1]}</option>
                    <option value="2">{OMNIRIG_SLOTS[2]}</option>
                  </select>
                  <Help k="settings.rigControl.omnirig.hint" />
                </SettingsField>
              )}

              {form.rigConn === 'icomlan' && (
                <>
                  <span className="settings-hint">
                    <T k="settings.rigControl.icomLan.hint" tags={{ b: <strong /> }} />
                  </span>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.icomLan.host.label')}</span>
                    <input disabled={locked('icomLanHost')} data-setting="icomLanHost"
                      className="settings-input"
                      type="text"
                      inputMode="decimal"
                      value={form.icomLanHost ?? ''}
                      onChange={(e) => update('icomLanHost', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {setAtStation('icomLanHost')}
                    <Help k="settings.rigControl.icomLan.host.hint" tags={{ b: <strong /> }} />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.icomLan.user.label')}</span>
                    <input
                      className="settings-input"
                      type="text"
                      maxLength={16}
                      value={form.icomLanUser ?? ''}
                      onChange={(e) => update('icomLanUser', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Help k="settings.rigControl.icomLan.user.hint" />
                  </SettingsField>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.icomLan.password.label')}</span>
                    <div className="settings-input-row">
                      <input
                        className="settings-input"
                        type="password"
                        maxLength={16}
                        value={icomLanPw}
                        placeholder={t('settings.rigControl.icomLan.password.placeholder')}
                        onChange={(e) => setIcomLanPw(e.target.value)}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={onSetIcomLanPassword}
                        disabled={!icomLanPw}
                      >
                        {t('settings.confirmations.credential.set.action')}
                      </button>
                      <button disabled={icomLanPwSaved !== true}
                        type="button"
                        className="settings-refresh"
                        onClick={onClearIcomLanPassword}
                        title={t('settings.confirmations.credential.forget.title')}
                      >
                        {t('settings.confirmations.credential.forget.action')}
                      </button>
                    </div>
                    <span className="settings-hint">
                      {icomLanPwSaved === true
                        ? t('settings.rigControl.icomLan.password.saved')
                        : icomLanPwSaved === false
                          ? t('settings.rigControl.icomLan.password.none')
                          : ''}{' '}
                      {t('settings.rigControl.icomLan.password.hint')}
                    </span>
                  </label>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.icomLan.port.label')}</span>
                    <input disabled={locked('icomLanPort')} data-setting="icomLanPort"
                      className="settings-input"
                      type="number"
                      inputMode="numeric"
                      value={String(form.icomLanPort ?? 50001)}
                      placeholder="50001"
                      onChange={(e) => updateNum('icomLanPort', Number(e.target.value))}
                      autoComplete="off"
                    />
                    {setAtStation('icomLanPort')}
                    <Help k="settings.rigControl.icomLan.port.hint" />
                  </SettingsField>
                </>
              )}

              {/* The TCI connection: the SDR program's own TCI server, one WebSocket. Find TCI
                  server reads the server's handshake and closes, writing nothing to it. The three
                  switches at the end are stored per radio; the spots switch takes effect when spots
                  over TCI arrive, and the note above says so. */}
              {form.rigConn === 'tci' && (
                <>
                  {/* A note across the whole row, not one cell's hint: what works and what is not
                      ready yet must not hide in a narrow column. */}
                  <p className="settings-note" data-tci-hint>
                    <T k="settings.rigControl.tci.hint" tags={{ b: <strong /> }} />
                  </p>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.tci.host.label')}</span>
                    <input
                      className="settings-input"
                      type="text"
                      value={form.tciHost ?? TCI_DEFAULT_HOST}
                      placeholder={TCI_DEFAULT_HOST}
                      onChange={(e) => update('tciHost', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <span className="settings-hint">
                      <T k="settings.rigControl.tci.host.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.tci.port.label')}</span>
                    <input
                      className="settings-input"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="65535"
                      value={String(form.tciPort ?? TCI_DEFAULT_PORT)}
                      placeholder={String(TCI_DEFAULT_PORT)}
                      onChange={(e) => updateNum('tciPort', Number(e.target.value))}
                      autoComplete="off"
                    />
                    <Help k="settings.rigControl.tci.port.hint" tags={{ b: <strong /> }} />
                  </SettingsField>
                  <div className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.tci.find.label')}</span>
                    <div className="settings-input-row">
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={onFindTci}
                        disabled={tciFinding}
                        title={t('settings.rigControl.tci.find.title')}
                      >
                        {tciFinding
                          ? t('settings.rigControl.tci.find.busy')
                          : t('settings.rigControl.tci.find.action')}
                      </button>
                    </div>
                    {/* Mounted while the section shows and empty until there is something to say,
                        as the rig filter's count is, so a screen reader hears each answer. */}
                    <span className="settings-hint" role="status" data-tci-find-status>
                      {tciFindNote}
                    </span>
                  </div>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.tci.trx.label')}</span>
                    <select
                      className="settings-input"
                      value={String(form.tciTrx ?? 0)}
                      onChange={(e) => updateNum('tciTrx', Number(e.target.value))}
                    >
                      {/* TCI numbers its transceivers from 0; the programs show them from 1. */}
                      {tciTrxChoices(form.tciTrx ?? 0).map((n) => (
                        <option key={n} value={String(n)}>
                          {n + 1}
                        </option>
                      ))}
                    </select>
                    <Help k="settings.rigControl.tci.trx.hint" />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.tci.dialect.label')}</span>
                    <select
                      className="settings-input"
                      value={tciDialectShown(form.tciDialect)}
                      onChange={(e) => selectTciDialect(e.target.value)}
                    >
                      {TCI_DIALECTS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label ?? t('settings.rigControl.tci.dialect.auto')}
                        </option>
                      ))}
                    </select>
                    <Help k="settings.rigControl.tci.dialect.hint" />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.tci.audio.label')}</span>
                    <span className="settings-input-row">
                      <input
                        type="checkbox"
                        checked={form.tciAudio ?? true}
                        onChange={(e) => updateBool('tciAudio', e.target.checked)}
                      />
                    </span>
                    <Help k="settings.rigControl.tci.audio.hint" />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.tci.pan.label')}</span>
                    <span className="settings-input-row">
                      <input
                        type="checkbox"
                        checked={form.tciPan ?? false}
                        onChange={(e) => updateBool('tciPan', e.target.checked)}
                      />
                    </span>
                    <Help k="settings.rigControl.tci.pan.hint" />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.tci.spots.label')}</span>
                    <span className="settings-input-row">
                      <input
                        type="checkbox"
                        checked={form.tciSpots ?? false}
                        onChange={(e) => updateBool('tciSpots', e.target.checked)}
                      />
                    </span>
                    <Help k="settings.rigControl.tci.spots.hint" stays />
                  </SettingsField>
                </>
              )}

              {form.rigConn === 'network' && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.netAddr.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.rigAddr}
                    onChange={(e) => update('rigAddr', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {(() => {
                    const dax = findDaxDevices(audio.input, audio.output)
                    // Bootstrapper, not enforcer: once BOTH sides are any DAX
                    // device (auto or hand-picked), stop offering to "fix" them
                    // — re-pairing over a manual endpoint choice was reverting
                    // the operator's working config (real-6400M report).
                    const paired = isDaxPaired(form.audioIn, form.audioOut)
                    return dax && !paired ? (
                      <button
                        type="button"
                        className="settings-test-btn"
                        onClick={() => {
                          update('audioIn', dax.input)
                          update('audioOut', dax.output)
                          pushToast(
                            t('settings.rigControl.dax.paired', {
                              input: dax.input,
                              output: dax.output,
                            }),
                            'success',
                            6000,
                          )
                        }}
                        title={t('settings.rigControl.dax.title')}
                      >
                        {t('settings.rigControl.dax.action', { device: dax.input })}
                      </button>
                    ) : null
                  })()}
                  <Help k="settings.rigControl.netAddr.hint" />
                  {/* Where an SDR operator finds the real number. Nothing here is a default —
                      every one of these programs lets the operator move the port, and the
                      Thetis field report was a rig served on a port that is Thetis's TCI
                      default, not its CAT default. Read the port out of the program.

                      ⚠️ THIS SENTENCE HAS BEEN WRONG TWICE. It first said TCI was "a WebSocket
                      protocol Nexus can't drive" (false — Hamlib has a TCI backend). It was then
                      rewritten to send the operator to model 7, on the evidence that
                      `strings libhamlib-4.dll` contains `tci1x.c`. That does not follow, and it
                      was checked the wrong way: source strings can be present while the backend
                      is not registered in the build. Measured on the real delivery path —
                        rigctld.exe -m 7 -r 127.0.0.1:50001  ->  "Unknown rig num 7, or
                        initialization error."
                      while `-m 1` starts fine, and `rigctl -l` lists no TCI/Expert/SunSDR entry
                      at all. Model 7 was removed from the catalog (2026-08-06); pointing anyone
                      at it was pointing them at a daemon that refuses to start.

                      The check that settles this class is one command: start rigctld on the
                      model and see whether it does. Do not infer a backend from a grep.

                      The TCI Server box now has a home of its own: Nexus's TCI client, the TCI
                      Connection choice, which never goes through rigctld. So the sentence sends a
                      TCI port there, and this field keeps the CAT server's. */}
                  <Help k="settings.rigControl.netAddr.sdrPorts" tags={{ b: <strong />, em: <em /> }} />
                </SettingsField>
              )}

              {/* Serial Port + Baud belong to whoever OPENS the port. With Network that is
                  rigctld over TCP; with OmniRig it is OmniRig itself, which owns the rig type,
                  the port and the baud — so asking for them here would be asking the operator
                  to configure the same radio twice and get it wrong once. TCI has no serial port:
                  the SDR program is reached over its own network server. */}
              {form.rigConn !== 'network' && form.rigConn !== 'omnirig' && form.rigConn !== 'icomlan' && form.rigConn !== 'tci' && (
                <>
              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.serialPort.label')}</span>
                <div className="settings-input-row">
                  {/* Combobox, not a bare <select>: some driver setups (virtual/SO2R COM
                      ports) make enumeration come back empty, so the operator must be able
                      to TYPE a port (e.g. COM16) — the datalist just offers the found ports. */}
                  <input
                    className="settings-input"
                    list="serial-port-list"
                    value={form.serialPort}
                    placeholder={t('settings.rigControl.serialPort.placeholder')}
                    onChange={(e) => update('serialPort', e.target.value)}
                  />
                  {/* Shared by the CAT + PTT port inputs. The label text shows the USB product
                      so two identical-looking ports (e.g. a Xiegu's SERIAL-A vs SERIAL-B) are
                      distinguishable in the suggestion list. */}
                  <datalist id="serial-port-list">
                    {portOptions.map((p) => (
                      <option key={p} value={p}>
                        {portLabels[p] || ''}
                      </option>
                    ))}
                  </datalist>
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={refreshPorts}
                    disabled={portsLoading}
                    title={t('settings.rigControl.serialPort.refresh.title')}
                  >
                    {portsLoading ? '…' : t('settings.rigControl.serialPort.refresh.action')}
                  </button>
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={() => handleAutoTestPorts()}
                    disabled={catTesting}
                    title={t('settings.rigControl.serialPort.autoTest.title')}
                  >
                    {catTesting ? '…' : t('settings.rigControl.serialPort.autoTest.action')}
                  </button>
                </div>
                <Help k={['settings.rigControl.serialPort.hint.mac', 'settings.rigControl.serialPort.hint.other', 'settings.rigControl.serialPort.xiegu', 'settings.rigControl.serialPort.xiegu.comNumber', 'settings.rigControl.serialPort.icom.mac', 'settings.rigControl.serialPort.icom.other']}>
                  {/* Never say "tty device": on a Mac the tty.* node is exactly the twin the
                      picker hides because it hangs CAT on carrier detect — cu.* is the one. */}
                  {IS_MAC
                    ? t('settings.rigControl.serialPort.hint.mac')
                    : t('settings.rigControl.serialPort.hint.other')}
                  {[3088, 3087, 3091, 3089, 3076].includes(form.rigModel) && (
                    <>
                      {' '}
                      <T
                        k="settings.rigControl.serialPort.xiegu"
                        tags={{ b: <strong /> }}
                        vals={{
                          note: IS_MAC
                            ? ''
                            : t('settings.rigControl.serialPort.xiegu.comNumber'),
                        }}
                      />
                    </>
                  )}
                  {[3078, 3081].includes(form.rigModel) && (
                    <>
                      {' '}
                      {/* One whole sentence per platform, each named by its own key: the guard
                          reads keys as literals, and a key computed in a ternary is a key no
                          extractor can see. */}
                      {IS_MAC ? (
                        <T k="settings.rigControl.serialPort.icom.mac" tags={{ b: <strong /> }} />
                      ) : (
                        <T k="settings.rigControl.serialPort.icom.other" tags={{ b: <strong /> }} />
                      )}
                    </>
                  )}
                </Help>
              </SettingsField>

              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.baud.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.baud)}
                  onChange={(e) => updateNum('baud', Number(e.target.value))}
                >
                  {(STANDARD_BAUDS.includes(form.baud)
                    ? STANDARD_BAUDS
                    : [form.baud, ...STANDARD_BAUDS]
                  ).map((b) => (
                    <option key={b} value={b}>
                      {b.toLocaleString()}
                    </option>
                  ))}
                </select>
                <Help k="settings.rigControl.baud.hint" tags={{ em: <em /> }} />
              </SettingsField>
                </>
              )}

              </Waits>
            </div>
            <div className="settings-cat-test">
              <button
                type="button"
                className="settings-testcat"
                onClick={handleTestCat}
                disabled={catTesting || modelWanted}
                title={modelWanted ? pickThenTest : t('settings.rigControl.testCat.title')}
              >
                {catTesting
                  ? t('settings.rigControl.testCat.testing')
                  : t('settings.rigControl.testCat.action')}
              </button>
              {modelWanted && (
                <span className="cat-result na" role="status">
                  {pickThenTest}
                </span>
              )}
              {nowCat && (
                <span className="cat-result na" role="status">
                  {nowCat}
                </span>
              )}
              {(() => {
                if (autoTestSecs != null)
                  return (
                    <span className="cat-result na" role="status">
                      {t('settings.cat.autoTest.busy', { seconds: autoTestSecs })}
                    </span>
                  )
                // The live status is the radio still in use, not the port just filled in.
                if (modelWanted && !catResult) return null
                // Show the just-run test result, else the live CAT status from the snapshot.
                const ok = catResult ? catResult.ok : radio?.catOk
                const raw = catResult ? catResult.detail : radio?.catDetail
                if (raw == null || raw === '') return null
                const detail = localizeRefusal(raw)
                const cls = ok === true ? 'ok' : ok === false ? 'fail' : 'na'
                const mark = ok === true ? '✓ ' : ok === false ? '✗ ' : ''
                return (
                  <span className={`cat-result ${cls}`} role="status">
                    {mark}
                    {catDetailText(detail)}
                  </span>
                )
              })()}
            </div>
          </SettingsSection>

          {/* AUDIO SITS HERE, DIRECTLY UNDER THE CAT ROWS, AND THAT PLACEMENT IS THE POINT.
              Picking the COM port and picking the sound card are not two topics — on a
              single-cable interface (Digirig, IC-705, FT-891) they are the same cable, set in
              the same minute. They used to be 1,129 lines and six fieldsets apart, with the
              satellite and rotator stack wedged between them, so an operator setting up a rig
              had to scroll past hardware they may not own to finish the job they started.
              Every established program in the hobby puts Radio and Audio adjacent (WSJT-X's
              Radio/Audio tabs, fldigi's Rig Control/Soundcard siblings) — an operator arriving
              from one of them expects it. Keep them together. */}
          <SettingsSection id="audio" {...fold('audio')}>
            <legend>{t('settings.audio.legend')} {whose()}</legend>
            <div className="settings-grid">
              {/* #582: on the TCI connection with Audio over TCI on (as it ships), receive and transmit
                  audio travel in the TCI session, so the two sound cards below are not in use. Said
                  here, where the operator looks for audio, with a way to the switch; the pickers stay,
                  dimmed with the reason, so a choice is kept for when the switch goes off. Nothing
                  about the routing changes here. */}
              {tciAudioOn && (
                <p className="settings-note" data-tci-audio-note>
                  <T
                    k="settings.audio.tci.note"
                    tags={{
                      link: (
                        <button type="button" className="settings-linkbtn" onClick={() => goTo('rig-control')} />
                      ),
                    }}
                  />
                </p>
              )}
              <Waits group="radio">
              <SettingsField data-not-in-use={tciAudioOn || undefined}>
                <span className="settings-label">{t('settings.audio.input.label')}</span>
                <div className="settings-input-row">
                  <select
                    className="settings-input"
                    value={form.audioIn}
                    onChange={(e) => update('audioIn', e.target.value)}
                  >
                    <option value="">{t('settings.audio.device.systemDefault')}</option>
                    {audioInOptions.map((d) => (
                      <option key={d} value={d}>
                        {audioLabel(d, 'input')}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={refreshAudio}
                    disabled={audioLoading}
                    title={t('settings.audio.refresh.title')}
                  >
                    {audioLoading ? '…' : t('settings.audio.refresh.action')}
                  </button>
                </div>
                {useInstead('audioIn', 'input')}
                {tciAudioOn && <span className="settings-hint">{t('settings.audio.tci.notInUse')}</span>}
                <Help k="settings.audio.input.hint" />
                {/* #522: with Nexus's own Flex client on, the radio's native DAX audio is a separate
                    switch, off as it ships, so the waterfall hears this input. Said here, where the
                    operator looks, until the audio comes from the radio (`flexDaxAudioMissing`). */}
                {flexDaxAudioMissing(form) && (
                  <span className="settings-hint">
                    <T
                      k="settings.audio.flexDax.note"
                      tags={{
                        link: (
                          <button
                            type="button"
                            className="settings-linkbtn"
                            onClick={() => goTo('rig-advanced')}
                          />
                        ),
                      }}
                    />
                  </span>
                )}
              </SettingsField>

              <SettingsField data-not-in-use={tciAudioOn || undefined}>
                <span className="settings-label">{t('settings.audio.output.label')}</span>
                <select
                  className="settings-input"
                  value={form.audioOut}
                  onChange={(e) => pickTxDevice(e.target.value)}
                >
                  <option value="">{t('settings.audio.device.systemDefault')}</option>
                  {audioOutOptions.map((d) => (
                    <option key={d} value={d}>
                      {audioLabel(d, 'output')}
                    </option>
                  ))}
                </select>
                {useInstead('audioOut', 'output')}
                {tciAudioOn && <span className="settings-hint">{t('settings.audio.tci.notInUse')}</span>}
                <Help k="settings.audio.output.hint" />
              </SettingsField>

              </Waits>
              <SettingsField as="div" className="settings-field settings-audio-scope">
                <span className="settings-label">{t('settings.audio.spectrum.label')}</span>
                <MiniSpectrum height={84} idleHint={t('settings.audio.spectrum.idle')} />
                <Help k="settings.audio.spectrum.hint" />
                {editingOtherRadio && (
                  <span className="settings-hint" data-hears="">{t('settings.audio.hears', { name: usedRadioName })}</span>
                )}
              </SettingsField>

              <SettingsField as="div">
                <span className="settings-label">
                  {t('settings.audio.rxLevel.label')}{' '}
                  {/* Live 100 ms poll (lock-free backend) — setting a gain against a needle
                      that answered 0.5–0.8 s late made level-setting guesswork. */}
                  <span className="settings-value"><LiveRxLevelDb /></span>
                </span>
                <LiveLevelMeter label={t('settings.audio.rxLevel.meter')} variant="full" />
                {/* Advice on the sound card picked above, so only where that card is what Nexus hears: not
                    for another radio than the one in use, nor while the audio comes over TCI or from the
                    Flex itself. A card that did not open says why below. */}
                {!editingOtherRadio && !tciAudioOn && !(flexClientServes(form) && form.flexNativeAudio) && !radio?.audioError && (
                  <RxAdvice
                    radio={radio}
                    model={form.rigModel}
                    card={`${form.audioIn} ${audioLabel(form.audioIn, 'input')}`}
                    instead={
                      form.audioIn !== (savedRef.current?.audioIn ?? form.audioIn)
                        ? t('rxAdvice.notYet.apply')
                        : form.audioIn === '' ? t('rxAdvice.defaultInput') : null
                    }
                    onRxGain={() => {
                      rxGainRef.current?.scrollIntoView({ block: 'nearest' })
                      rxGainRef.current?.focus({ preventScroll: true })
                    }}
                  />
                )}
                <Help k="settings.audio.rxLevel.hint" />
                {radio?.audioError && (
                  <span className="cat-result fail" role="alert">✗ {radio.audioError}</span>
                )}
              </SettingsField>
              {/* The same sentence while operating (RxLevelLine): this computer's, so not on one driving another
                  station, where it never comes up. */}
              {!drivesAnotherStation() && (
                <SettingsField>
                  <span className="settings-label">{t('rxLine.label')}</span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={rxLevelLine}
                      onChange={(e) => setRxLevelLine(e.target.checked)}
                      aria-label={t('rxLine.label')}
                    />
                    <Help k="rxLine.hint" />
                  </span>
                </SettingsField>
              )}

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.audio.txPower.label')}{' '}
                  <span className="settings-value">{Math.round(form.txLevel * 100)}%</span>
                </span>
                <input
                  className="settings-slider"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  // Slider POSITION is not tx_level directly: position^2 -> level, sqrt(level)
                  // -> position. The real hardware-usable drive range (0 up to just past where
                  // ALC engages) sits in only the bottom ~15-20% of a linear slider, so a
                  // square-law curve spreads that critical region across most of the travel.
                  // The stored/persisted tx_level meaning is completely unchanged - only how
                  // far the slider has to travel to reach a given level. Rounded to the 0.01
                  // step grid: an unrounded sqrt() rarely lands on a step boundary, and a
                  // range input with a step-mismatched value fails HTML5 constraint validation
                  // - which silently blocks the WHOLE settings form's submit, not just this
                  // field, the moment this component mounts with a level that doesn't happen
                  // to have a perfect-square root.
                  value={String(Math.round(Math.sqrt(form.txLevel) * 100) / 100)}
                  onChange={(e) => {
                    const level = Number(e.target.value) ** 2
                    if (!editingOtherRadio) driveLeftRef.current = { form: driveLeftRef.current?.form ?? newDriveForm(), level }
                    updateNum('txLevel', level)
                    applyTxLevelLive(level)
                  }}
                  onPointerUp={(e) =>
                    applyTxLevelLive(Number((e.target as HTMLInputElement).value) ** 2, true)
                  }
                  onKeyUp={(e) =>
                    applyTxLevelLive(Number((e.target as HTMLInputElement).value) ** 2, true)
                  }
                  aria-label={t('settings.audio.txPower.aria')}
                />
                <span className="settings-hint">
                  {editingOtherRadio ? (
                    otherRadioLevelHint
                  ) : (
                    <T k="settings.audio.txPower.hint" tags={{ b: <strong />, em: <em /> }} />
                  )}
                </span>
              </label>

              {/* THE TX METERS BESIDE THE DRIVE (#461): set the drive against the radio's ALC without
                  leaving Settings. The cockpits' read-only TxMeters (`pinned`: live while keyed, the
                  last readings held between overs), nothing in it to press. Only for the radio in
                  use, the one they measure: under another radio's Drive they would be the wrong
                  radio's ALC. */}
              {radio && !editingOtherRadio && (
                <div className="settings-field">
                  <TxMeters radio={radio} pinned />
                </div>
              )}


              <SettingsField>
                <span className="settings-label">
                  {t('settings.audio.rxGain.label')}{' '}
                  <span className="settings-value">×{(form.rxGain ?? 1).toFixed(1)}</span>
                </span>
                <input
                  ref={rxGainRef}
                  className="settings-slider"
                  type="range"
                  min="1"
                  max="8"
                  step="0.1"
                  value={String(form.rxGain ?? 1)}
                  onChange={(e) => updateNum('rxGain', Number(e.target.value))}
                  onPointerUp={(e) => applyRxGainLive(Number((e.target as HTMLInputElement).value))}
                  onKeyUp={(e) => applyRxGainLive(Number((e.target as HTMLInputElement).value))}
                  aria-label={t('settings.audio.rxGain.aria')}
                />
                <Help k="settings.audio.rxGain.hint" stays={editingOtherRadio}>
                  {editingOtherRadio ? otherRadioLevelHint : t('settings.audio.rxGain.hint')}
                </Help>
              </SettingsField>

              {/* #381: which input a CAT key-down selects. Offered where Rust's `cat_ptt_mode` can
                  honour it — CAT PTT, not OmniRig (its own rig file keys the radio), a radio whose
                  Hamlib driver has a working mic/data PTT — and hidden everywhere else, where the
                  radio keys as it always has whatever is stored. */}
              {form.pttMethod === 'cat' && form.rigConn !== 'omnirig' && pttMicDataModels.includes(form.rigModel) && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.txAudio.label')}</span>
                  <select
                    className="settings-input"
                    // Read as Rust reads it (`tx_audio_source_is_rear`), so the box never shows
                    // Front/Mic for a stored value the radio loop treats as Rear/Data.
                    value={(form.txAudioSource ?? '').trim().toLowerCase() === 'rear' ? 'rear' : 'front'}
                    onChange={(e) => update('txAudioSource', e.target.value)}
                  >
                    <option value="front">{t('settings.rigControl.txAudio.front')}</option>
                    <option value="rear">{t('settings.rigControl.txAudio.rear')}</option>
                  </select>
                  <Help k="settings.rigControl.txAudio.hint" tags={{ b: <strong /> }} />
                </SettingsField>
              )}
            </div>
          </SettingsSection>

          <SettingsSection id="computer-sound" {...fold('computer-sound')} {...cards('computer-sound')}>
            <legend>{t('settings.computerSound.legend')}</legend>
            <div className="settings-subsections">
          {/* The computer's microphone for Phone: per radio, off by default. With it on, Phone's PTT sends this computer's
              microphone to the radio by its transmit audio route (crates/tempo-app/src/engine/pc_mic.rs); off, PTT keys
              the radio's own microphone. */}
          <SettingsSection id="computer-microphone" {...fold('computer-microphone')}>
            <legend>{t('settings.audio.pcMic.title')} {whose()}</legend>
            <div className="settings-grid">
              <div className="settings-field">
                <span className="settings-label">{t('settings.audio.pcMic.label')}</span>
                <button disabled={locked('pcMic')} data-setting="pcMic"
                  type="button"
                  role="switch"
                  aria-checked={form.pcMic ?? false}
                  className={`toggle${form.pcMic ? ' on' : ''}`}
                  onClick={() => updateBool('pcMic', !form.pcMic)}
                  aria-label={t('settings.audio.pcMic.label')}
                >
                  <span className="toggle-knob" />
                </button>
                {setAtStation('pcMic')}
                <span className="settings-hint">{t('settings.audio.pcMic.hint')}</span>
              </div>
              {/* With the switch off too: RADEV2 takes this microphone whatever it says, and its panel leads here. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.audio.pcMic.device.label')}</span>
                <select disabled={locked('pcMicDevice')} data-setting="pcMicDevice"
                  className="settings-input"
                  value={form.pcMicDevice ?? ''}
                  onChange={(e) => update('pcMicDevice', e.target.value)}
                >
                  <option value="">{t('settings.audio.pcMic.device.none')}</option>
                  {pcMicOptions.map((d) => (
                    <option key={d} value={d}>
                      {audioLabel(d, 'input')}
                    </option>
                  ))}
                </select>
                {setAtStation('pcMicDevice')}
                <span className="settings-hint">{t('settings.audio.pcMic.device.hint')}</span>
                {/* Nexus keys a Front/Mic radio on its microphone input: the radio must be set
                    to transmit the USB/rear audio this microphone arrives on (engine/pc_mic.rs). In USB
                    and LSB, so with the switch on; from a computer driving the station whatever it says. */}
                {(form.pcMic || stationOnly('pcMic')) && (
                  <span className="settings-hint">{t('settings.audio.pcMic.radioInput')}</span>
                )}
              </label>
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.audio.pcMic.gain.label')}{' '}
                  <span className="settings-value">
                    {t('settings.audio.pcMic.gain.value', { db: Math.round(form.pcMicGainDb ?? 0) })}
                  </span>
                </span>
                <input disabled={locked('pcMicGainDb')} data-setting="pcMicGainDb"
                  className="settings-slider"
                  type="range"
                  min="-20"
                  max="20"
                  step="1"
                  value={String(Math.round(form.pcMicGainDb ?? 0))}
                  onChange={(e) => updateNum('pcMicGainDb', Number(e.target.value))}
                  aria-label={t('settings.audio.pcMic.gain.label')}
                />
                {setAtStation('pcMicGainDb')}
                <span className="settings-hint">{t('settings.audio.pcMic.gain.hint')}</span>
              </label>
            </div>
          </SettingsSection>

          <SettingsSection id="headphone-monitor" {...fold('headphone-monitor')}>
            <legend>{t('settings.headphoneMonitor.legend')} {whose()}</legend>
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">
                  {t('settings.headphoneMonitor.enable.label')}
                </span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.monitorEnabled}
                    onChange={(e) => updateBool('monitorEnabled', e.target.checked)}
                    aria-label={t('settings.headphoneMonitor.enable.aria')}
                  />
                  <Help k="settings.headphoneMonitor.enable.hint" />
                </span>
              </SettingsField>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.headphoneMonitor.device.label')}
                </span>
                <select
                  className="settings-input"
                  value={form.monitorDevice ?? ''}
                  onChange={(e) => update('monitorDevice', e.target.value)}
                  disabled={!form.monitorEnabled}
                >
                  <option value="">{t('settings.audio.device.systemDefault')}</option>
                  {monitorOutOptions.map((d) => (
                    <option key={d} value={d}>
                      {audioLabel(d, 'output')}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">
                  {t('settings.headphoneMonitor.device.hint')}
                </span>
                {IS_LINUX && (
                  <span className="settings-hint">
                    {t('settings.headphoneMonitor.device.linuxHint')}
                  </span>
                )}
              </label>

              <SettingsField>
                <span className="settings-label">
                  {t('settings.headphoneMonitor.level.label')}{' '}
                  {/* #480: past 100% the level is a boost, shown in dB (listeningLevel). */}
                  <span className="settings-value">{levelText(form.monitorLevel ?? 0.5)}</span>
                </span>
                <input
                  className="settings-slider"
                  type="range"
                  min="0"
                  max={String(SLIDER_MAX)}
                  step="0.01"
                  value={String(Math.round(levelToSlider(form.monitorLevel ?? 0.5) * 100) / 100)}
                  onChange={(e) => updateNum('monitorLevel', sliderToLevel(Number(e.target.value)))}
                  disabled={!form.monitorEnabled}
                  aria-label={t('settings.headphoneMonitor.level.aria')}
                />
                <Help k="settings.headphoneMonitor.level.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

            </div>
          </SettingsSection>

          {/* ---- Scope source: the radio's own panadapter, or an SDRplay receiver through
              SDRconnect. The picked radio's own: an SDR fed from one radio's RX OUT is that radio's.
              Receive only — nothing here reaches the transmitter or the rig's CAT. ---- */}
          <SettingsSection id="scope-source" {...fold('scope-source')}>
            <legend>{t('settings.scopeSource.legend')} {whose()}</legend>
            <Help k="settings.scopeSource.note" note />
            <div className="settings-grid">
              <SettingsField>
                <span className="settings-label">{t('settings.scopeSource.source.label')}</span>
                <select
                  className="settings-input"
                  value={scopeFromSdrconnect ? 'sdrconnect' : 'radio'}
                  onChange={(e) => update('scopeSource', e.target.value)}
                >
                  <option value="radio">{t('settings.scopeSource.source.radio')}</option>
                  <option value="sdrconnect">{t('settings.scopeSource.source.sdrconnect')}</option>
                </select>
                <Help k="settings.scopeSource.source.hint" />
                {pickedRadio()}
              </SettingsField>
              {scopeFromSdrconnect && (
                <>
                  <SettingsField>
                    <span className="settings-label">{t('settings.scopeSource.host.label')}</span>
                    <input
                      className="settings-input"
                      type="text"
                      value={form.sdrconnectHost ?? SDRCONNECT_DEFAULT_HOST}
                      placeholder={SDRCONNECT_DEFAULT_HOST}
                      onChange={(e) => update('sdrconnectHost', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Help k="settings.scopeSource.host.hint" />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.scopeSource.port.label')}</span>
                    <input
                      className="settings-input"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="65535"
                      value={String(form.sdrconnectPort ?? SDRCONNECT_DEFAULT_PORT)}
                      placeholder={String(SDRCONNECT_DEFAULT_PORT)}
                      onChange={(e) => updateNum('sdrconnectPort', Number(e.target.value))}
                      autoComplete="off"
                    />
                    <Help k="settings.scopeSource.port.hint" />
                  </SettingsField>
                  <SettingsField>
                    <span className="settings-label">{t('settings.scopeSource.follow.label')}</span>
                    <select
                      className="settings-input"
                      value={(form.sdrconnectFollow ?? '').trim().toLowerCase() === 'scroll' ? 'scroll' : 'centre'}
                      onChange={(e) => update('sdrconnectFollow', e.target.value)}
                    >
                      <option value="centre">{t('settings.scopeSource.follow.centre')}</option>
                      <option value="scroll">{t('settings.scopeSource.follow.scroll')}</option>
                    </select>
                    <Help k="settings.scopeSource.follow.hint" />
                  </SettingsField>
                  {/* Across the whole row: the one line here about the operator's hardware. */}
                  <p className="settings-note" data-sdrconnect-rf-safety>
                    {t('settings.scopeSource.rfSafety')}
                  </p>
                </>
              )}
            </div>
          </SettingsSection>

          <SettingsSection id="rig-more" {...fold('rig-more')}>
            <legend>{t('settings.rigMore.legend')}</legend>
            <div className="settings-grid">
              <SettingsField as="div">
                <span className="settings-label">{t('settings.rigControl.split.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.rigControl.split.label')}
                >
                  {SPLIT_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      className={`theme-chip${(form.splitMode ?? 'none') === m.value ? ' active' : ''}`}
                      aria-pressed={(form.splitMode ?? 'none') === m.value}
                      onClick={() => setSplitMode(m.value)}
                    >
                      {t(m.labelKey)}
                    </button>
                  ))}
                </div>
                <Help k="settings.rigControl.split.hint" />
                {editingOtherRadio && pickedRadio()}
              </SettingsField>

              {/* `splitDetectEnabled` shipped in 1.9.1 as "new in Settings" with no control at
                  all, so only an edited settings.json could turn it on. Beside Split operation because
                  both are about the radio's split, and each radio's own. Read-only from a
                  browser: the station refuses the write (WRITE_DENIED_KEYS). */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.rigControl.splitDetect.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.splitDetectEnabled ?? false}
                    className={`toggle${form.splitDetectEnabled ? ' on' : ''}`}
                    onClick={() => updateBool('splitDetectEnabled', !form.splitDetectEnabled)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.rigControl.splitDetect.hint')}</span>
                {pickedRadio()}
              </div>

              {/* "Read the sub receiver" (operator ruling 2026-12-01, default On request only).
                  Station-wide, and also on the SUB row itself. It only turns Sub reads down,
                  so it is not a station-only setting: an unknown value loads as On request only
                  on the station's side. */}
              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.subRead.label')}</span>
                <select
                  className="settings-input"
                  value={form.subReadMode ?? 'onRequest'}
                  onChange={(e) => update('subReadMode', e.target.value as never)}
                >
                  <option value="off">{t('phone.sub.readMode.off')}</option>
                  <option value="onRequest">{t('phone.sub.readMode.onRequest')}</option>
                  <option value="slowly">{t('phone.sub.readMode.slowly')}</option>
                </select>
                <Help k="settings.rigControl.subRead.hint" />
              </SettingsField>

              <SettingsField>
                <span className="settings-label">
                  {t('settings.rigControl.wheel.label')}{' '}
                  <span className="settings-value">×{(form.wheelTuneSensitivity ?? 1).toFixed(2)}</span>
                </span>
                <input
                  className="settings-slider"
                  type="range"
                  min="0.25"
                  max="2"
                  step="0.05"
                  value={String(form.wheelTuneSensitivity ?? 1)}
                  onChange={(e) => updateNum('wheelTuneSensitivity', Number(e.target.value))}
                  aria-label={t('settings.rigControl.wheel.aria')}
                />
                <Help k="settings.rigControl.wheel.hint" />
              </SettingsField>

              <SettingsField>
                <span className="settings-label">{t('settings.rigControl.zeroLower.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.zeroLowerDigits === true}
                  className={`toggle${form.zeroLowerDigits === true ? ' on' : ''}`}
                  onClick={() => updateBool('zeroLowerDigits', form.zeroLowerDigits !== true)}
                >
                  <span className="toggle-knob" />
                </button>
                <Help k="settings.rigControl.zeroLower.hint" />
              </SettingsField>
            </div>
            <SettingsGroup
              id="rig-advanced"
              title={t('settings.rigControl.advanced.title')}
              defaultOpen={false}
            >

              <label className="settings-field">
                <span className="settings-label">{t('settings.rigControl.plainSsb.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.dataModesPlainSsb ?? false}
                  className={`toggle${form.dataModesPlainSsb ? ' on' : ''}`}
                  onClick={() => updateBool('dataModesPlainSsb', !form.dataModesPlainSsb)}
                >
                  <span className="toggle-knob" />
                </button>
                <span className="settings-hint">
                  <T k="settings.rigControl.plainSsb.hint" tags={{ b: <strong /> }} />
                </span>
              </label>

              {/* #130 (PA3GYQ). Beside the plain-SSB switch on purpose: both decide which MODE
                  WORD this radio is commanded for soundcard audio, and this one inherits the
                  other's mapping (`plain_ssb_if_configured` sends PKTFM back to plain FM). */}
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.rigControl.sstvHoldData.label')}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.sstvHoldDataSubmode ?? false}
                  className={`toggle${form.sstvHoldDataSubmode ? ' on' : ''}`}
                  onClick={() => updateBool('sstvHoldDataSubmode', !form.sstvHoldDataSubmode)}
                >
                  <span className="toggle-knob" />
                </button>
                <span className="settings-hint">
                  <T k="settings.rigControl.sstvHoldData.hint" tags={{ b: <strong /> }} />
                </span>
              </label>

              {/* #393. APRS's mode word, beside the two switches above for the same reason. Off by
                  default, so an APRS setup that works in plain FM keeps working; offered only on
                  a radio with a DATA-FM mode the engine knows (`aprs_data_fm_available`). */}
              {APRS_DATA_FM_MODELS.includes(form.rigModel) && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.rigControl.aprsDataFm.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.aprsDataFm ?? false}
                    className={`toggle${form.aprsDataFm ? ' on' : ''}`}
                    onClick={() => updateBool('aprsDataFm', !form.aprsDataFm)}
                  >
                    <span className="toggle-knob" />
                  </button>
                  <span className="settings-hint">
                    {/* The FT-991A's packet port menu, or an Icom's DATA MOD input. */}
                    {form.rigModel === 1035 ? (
                      <T k="settings.rigControl.aprsDataFm.hint" tags={{ b: <strong /> }} />
                    ) : (
                      <T k="settings.rigControl.aprsDataFm.hintIcom" tags={{ b: <strong /> }} />
                    )}
                  </span>
                </label>
              )}

              {/* Offered on the ENGINE's question — the model number — not on what the model
                  NAME happens to look like. And when the answer is "this radio qualifies but
                  the connection cannot carry it", the control is DISABLED WITH THE REASON
                  rather than hidden: an absent control is a mystery, a greyed one with a
                  sentence is an answer. (IC-7610 report, 2026-08-19.) */}
              {NATIVE_CIV_MODELS.includes(form.rigModel) && (
                  <SettingsField>
                    <span className="settings-label">
                      {t('settings.rigControl.icomNative.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.icomNativeCat ?? false}
                      className={`toggle${form.icomNativeCat ? ' on' : ''}`}
                      disabled={civBlocked !== null}
                      onClick={() => updateBool('icomNativeCat', !form.icomNativeCat)}
                    >
                      <span className="toggle-knob" />
                    </button>
                    <Help k={['settings.rigControl.icomNative.icomlan', 'settings.rigControl.icomNative.hint']} stays={civBlocked !== null}>
                      {civBlocked === 'network' ? (
                        'Not available on a network connection: the CI-V engine speaks to the radio over its serial port, and a LAN-connected radio has none for Nexus to open. Connect this radio by USB to use it.'
                      ) : civBlocked === 'omnirig' ? (
                        'Not available through OmniRig: OmniRig holds the COM port, so Nexus cannot open it to speak CI-V.'
                      ) : civBlocked === 'icomlan' ? (
                        t('settings.rigControl.icomNative.icomlan')
                      ) : (
                        <T k="settings.rigControl.icomNative.hint" tags={{ b: <strong /> }} />
                      )}
                    </Help>
                  </SettingsField>
                )}

              {/* #528: the radio's CI-V address, for a radio whose address was changed on its menu
                  (it answers on nothing else). Blank is the model's own. Offered where Nexus's
                  CI-V daemon or rigctld opens the radio's CI-V (`civAddrFieldShown`); a value that
                  is not an address refuses the Save (`checkRigForm`). */}
              {civAddrFieldShown(form.rigModel, form.rigConn) && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.civAddr.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.civAddr ?? ''}
                    onChange={(e) => update('civAddr', e.target.value)}
                    aria-invalid={parseCivAddr(form.civAddr ?? '') === 'bad'}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Help k="settings.rigControl.civAddr.hint" />
                </SettingsField>
              )}

              {/* WHICH Icom data mode. Only for the radios that have more than one (see
                  dataModePickerShown), and only through Nexus's own CI-V engine (the native
                  switch, or the Icom network connection, which always uses it): Hamlib's PKT
                  modes always select D1, so offering the choice on that path would be a control
                  that does nothing. */}
              {dataModePickerShown(form.rigModel) && (
                <SettingsField>
                  <span className="settings-label">Data mode</span>
                  <select
                    className="settings-input"
                    value={String(form.icomDataMode ?? 1)}
                    disabled={!civAppliesDataMode}
                    onChange={(e) => updateNum('icomDataMode', Number(e.target.value))}
                  >
                    <option value="1">D1</option>
                    <option value="2">D2</option>
                    <option value="3">D3</option>
                  </select>
                  <span className="settings-hint">
                    {civAppliesDataMode
                      ? 'Which DATA mode this radio is put into for digital operating. Pick the one your USB audio is wired to — D1 unless you changed it on the radio. Needs a bench check on a real radio before it is trusted.'
                      : NATIVE_CIV_MODELS.includes(form.rigModel)
                        ? 'Needs the native CI-V connection above: through Hamlib the radio always lands on D1.'
                        : 'Needs the Icom network connection: through Hamlib the radio always lands on D1.'}
                  </span>
                </SettingsField>
              )}

              {/* #417: WHICH WATERFALL this radio draws where Nexus streams the Icom's own scope —
                  the radio's scope (the default, as every release has) or the sound card's audio
                  waterfall, finer close in. Per radio. Offered where the CI-V engine can stream a
                  scope (the native switch's scope radios, or the Icom network connection), and
                  disabled with the reason when the native switch is off: on Hamlib the waterfall is
                  already the audio one. Read as Rust reads it (`native_scope_is_audio`). */}
              {(NATIVE_CIV_MODELS.includes(form.rigModel) || form.rigConn === 'icomlan') && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.waterfallSource.label')}</span>
                  <select
                    className="settings-input"
                    value={(form.nativeScope ?? '').trim().toLowerCase() === 'audio' ? 'audio' : 'auto'}
                    disabled={!civAppliesDataMode}
                    onChange={(e) => update('nativeScope', e.target.value)}
                  >
                    <option value="auto">{t('settings.rigControl.waterfallSource.radio')}</option>
                    <option value="audio">{t('settings.rigControl.waterfallSource.audio')}</option>
                  </select>
                  <Help k={['settings.rigControl.waterfallSource.hint', 'settings.rigControl.waterfallSource.needsNative']} stays={!civAppliesDataMode}>
                    {civAppliesDataMode
                      ? t('settings.rigControl.waterfallSource.hint')
                      : t('settings.rigControl.waterfallSource.needsNative')}
                  </Help>
                </SettingsField>
              )}

              {/* SmartSDR-only streams, gated on the MODEL NUMBER — never on the model's name.
                  A name-sniff for "flex" also matched the PowerSDR entry, offering an ANAN/HL2
                  operator a SmartSDR VITA-49 stream that radio cannot serve. `native_spectrum_kind`
                  in Rust has always gated on 2036|23005; this is the UI catching up. */}
              {((form.rigConn === 'network' &&
                ([2036, 23005].includes(form.rigModel) || (form.flexRadioIp ?? '').trim() !== '')) ||
                flexPanNeedsNetwork) && (
                  <SettingsField>
                    <span className="settings-label">
                      {t('settings.rigControl.flexPan.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      disabled={flexPanNeedsNetwork}
                      aria-checked={form.flexNativePan ?? false}
                      className={`toggle${form.flexNativePan ? ' on' : ''}`}
                      onClick={() => updateBool('flexNativePan', !form.flexNativePan)}
                    >
                      <span className="toggle-knob" />
                    </button>
                    {flexPanNeedsNetwork && (
                      <span className="settings-hint">{t('settings.rigControl.flexNeedsNetwork')}</span>
                    )}
                    <Help k="settings.rigControl.flexPan.hint" tags={{ b: <strong /> }} />
                  </SettingsField>
                )}

              {/* The FT-710's own RF panadapter, per radio. Model-gated: 1049 is the only rig
                  whose bridge this speaks, and offering it on anything else would be an invitation
                  to a setting that cannot work. The hint names the TWO preconditions, because a
                  silent scope has exactly two causes and one of them is not on the radio. */}
              {form.rigModel === 1049 && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.yaesuScope.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.yaesuRfScope ?? false}
                    className={`toggle${form.yaesuRfScope ? ' on' : ''}`}
                    onClick={() => updateBool('yaesuRfScope', !form.yaesuRfScope)}
                    title={t('settings.rigControl.yaesuScope.title')}
                  >
                    <span className="toggle-knob" />
                  </button>
                  <Help k="settings.rigControl.yaesuScope.hint" tags={{ b: <strong /> }} />
                </SettingsField>
              )}

              {/* Same model-number gate as the panadapter above — see the note there. Unlike the
                  panadapter it rides the native client, which does not depend on the connection,
                  so a Flex model shows it live on Serial too (and it can always be turned off). */}
              {((form.rigConn === 'network' &&
                ([2036, 23005].includes(form.rigModel) || (form.flexRadioIp ?? '').trim() !== '')) ||
                [2036, 23005].includes(form.rigModel)) && (
                  <label className="settings-field">
                    <span className="settings-label">
                      {t('settings.rigControl.flexAudio.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      disabled={flexClientNotHere && !form.flexNativeAudio}
                      aria-checked={form.flexNativeAudio ?? false}
                      className={`toggle${form.flexNativeAudio ? ' on' : ''}`}
                      onClick={() => updateBool('flexNativeAudio', !form.flexNativeAudio)}
                    >
                      <span className="toggle-knob" />
                    </button>
                    {flexClientNotHere && (
                      <span className="settings-hint">{t('settings.rigControl.flexClientNotHere')}</span>
                    )}
                    <span className="settings-hint">
                      <T k="settings.rigControl.flexAudio.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                )}

              {/* Nexus's own Flex client as this radio's CAT: Beta, opt-in per radio (operator
                  ruling, 2026-10-03), with SmartSDR CAT the default and the fallback. The Rust
                  side serves it only on these two model numbers and with the radio's own address
                  set, on any connection but OmniRig, the Icom network connection and TCI
                  (`flex_client_reachable`), so the toggle shows on the models alone and says so
                  there (`flexClientNotHere`). */}
              {[2036, 23005].includes(form.rigModel) && (
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.rigControl.flexClient.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    disabled={flexClientNotHere && !form.flexNativeCat}
                    aria-checked={form.flexNativeCat ?? false}
                    className={`toggle${form.flexNativeCat ? ' on' : ''}`}
                    onClick={() => updateBool('flexNativeCat', !form.flexNativeCat)}
                  >
                    <span className="toggle-knob" />
                  </button>
                  {flexClientNotHere && (
                    <span className="settings-hint">{t('settings.rigControl.flexClientNotHere')}</span>
                  )}
                  <span className="settings-hint">
                    <T k="settings.rigControl.flexClient.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>
              )}

              {/* The client's Beta setting for CW, Tune and the ATU, which no bench has confirmed yet
                  (operator ruling, 2026-10-14, "A Beta setting, off by default"). Per radio, and
                  shown wherever Nexus's own Flex client can run, the one place it means anything
                  (`flex_client_reachable` and the opt-in above). That is Serial as well as Network,
                  though not OmniRig, the Icom network connection or TCI: the client talks to the
                  radio at its own address and honours this there, so hiding it off the network left
                  a setting no one could turn off. Only at
                  the shack: a press that comes through the Remote stream changes nothing. */}
              {[2036, 23005].includes(form.rigModel) &&
                form.flexNativeCat &&
                (form.flexRadioIp ?? '').trim() !== '' && (
                  <label className="settings-field">
                    <span className="settings-label">
                      {t('settings.rigControl.flexUnbenched.label')}
                    </span>
                    <button
                      disabled={locked('flexNativeUnbenched') || (flexClientNotHere && !form.flexNativeUnbenched)}
                      data-setting="flexNativeUnbenched"
                      type="button"
                      role="switch"
                      aria-checked={form.flexNativeUnbenched ?? false}
                      className={`toggle${form.flexNativeUnbenched ? ' on' : ''}`}
                      onClick={() => {
                        // Read before anything else, while the stream's dispatch is still running.
                        if (isStreamInput()) {
                          pushToast(t('remote.lan.atShackOnly'), 'error')
                          return
                        }
                        updateBool('flexNativeUnbenched', !form.flexNativeUnbenched)
                      }}
                    >
                      <span className="toggle-knob" />
                    </button>
                    {setAtStation('flexNativeUnbenched')}
                    {flexClientNotHere && (
                      <span className="settings-hint">{t('settings.rigControl.flexClientNotHere')}</span>
                    )}
                    <span className="settings-hint">
                      <T k="settings.rigControl.flexUnbenched.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                )}

              {/* Nexus's spots on the radio's own panadapter, per radio and off by default: the TCI
                  radio's spots switch, for a Flex through Nexus's own client, so it shows where the
                  switch above does. Every spot goes up with the radio's trigger action off: a click
                  on one in SmartSDR or on a Maestro tunes nothing. */}
              {[2036, 23005].includes(form.rigModel) &&
                form.flexNativeCat &&
                (form.flexRadioIp ?? '').trim() !== '' && (
                  <SettingsField>
                    <span className="settings-label">{t('settings.rigControl.flexSpots.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      disabled={flexClientNotHere && !form.flexSpots}
                      aria-checked={form.flexSpots ?? false}
                      className={`toggle${form.flexSpots ? ' on' : ''}`}
                      onClick={() => updateBool('flexSpots', !form.flexSpots)}
                    >
                      <span className="toggle-knob" />
                    </button>
                    {flexClientNotHere && (
                      <span className="settings-hint">{t('settings.rigControl.flexClientNotHere')}</span>
                    )}
                    <Help k="settings.rigControl.flexSpots.hint" tags={{ b: <strong /> }} />
                  </SettingsField>
                )}

              {/* The log records Nexus's own CI-V engine, so it is offered where that engine drives
                  the radio, asked the way the native switch above asks it: by the model NUMBER and
                  the connection (`civBlocked`, the engine's `native_civ_model`), with the switch on,
                  or on the Icom network connection. It was asked of the model NAME, which hid it from
                  an IC-7610 stored as "Icom 7610" and offered it to a radio merely named like one. */}
              {(form.rigConn === 'icomlan'
                ? ICOM_LAN_MODELS.includes(form.rigModel)
                : civBlocked === null && form.icomNativeCat) && (
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.civLog.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={civLogPath !== null}
                      className={`toggle${civLogPath !== null ? ' on' : ''}`}
                      onClick={() =>
                        void withErrorToast(
                          () => civDiagnosticLog(civLogPath === null),
                          t('settings.rigControl.civLog.failed'),
                        ).then((path) => {
                          if (path === undefined) return // error already toasted
                          setCivLogPath(path === '' ? null : path)
                        })
                      }
                    >
                      <span className="toggle-knob" />
                    </button>
                    <span className="settings-hint">
                      {civLogPath !== null ? (
                        <T
                          k="settings.rigControl.civLog.recording"
                          tags={{ b: <strong />, code: <code /> }}
                          vals={{ path: civLogPath }}
                        />
                      ) : (
                        t('settings.rigControl.civLog.idle')
                      )}
                    </span>
                  </label>
                )}

              {/* The radio's own scope stream, MEASURED (`radio.scopeRate`): read only, on the same
                  radios as the CI-V log above. The SPEED is the radio's menu word, as it shows it. */}
              {(form.rigConn === 'icomlan'
                ? ICOM_LAN_MODELS.includes(form.rigModel)
                : civBlocked === null && form.icomNativeCat) && (
                  <SettingsField as="div" data-testid="scope-rate">
                    <span className="settings-label">{t('settings.rigControl.scopeRate.label')}</span>
                    {radio?.scopeRate && (
                      <span>
                        {t('settings.rigControl.scopeRate.value', {
                          rate: radio.scopeRate.sweepsPerSec.toFixed(1),
                          dropped: String(radio.scopeRate.dropped),
                          speed:
                            radio.scopeRate.speed?.toUpperCase() ??
                            t('settings.rigControl.scopeRate.speedUnknown'),
                        })}
                      </span>
                    )}
                    <Help k="settings.rigControl.scopeRate.idle" stays={!radio?.scopeRate} />
                  </SettingsField>
                )}

              {(form.rigModel === 2036 || form.rigModel === 23005) && (
                <SettingsField>
                  <span className="settings-label">{t('settings.rigControl.flexIp.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.flexRadioIp}
                    onChange={(e) => update('flexRadioIp', e.target.value)}
                    autoComplete="off"
                  />
                  <Help k="settings.rigControl.flexIp.hint" tags={{ em: <em /> }} />
                </SettingsField>
              )}


              {/* ⚠️ THE TWO #145 DECLARATIONS — a rig that KEYS THE TRANSMITTER AT APP LAUNCH.
                  These are not preferences, they are the operator DECLARING something about a
                  cable only they can see, replacing an inference that has now been wrong three
                  times. They sit behind this collapsed disclosure on purpose, and both hints
                  WARN rather than describe, because the failure mode is silent and asymmetric:
                  Hamlib's `rig_open` refuses `<line>_state` on the line it is keying with,
                  returns -RIG_ECONF, and rigctld DOES NOT EXIT — it goes on serving a rig it
                  never opened, so the operator sees CAT connected and a radio that ignores it.
                  Which backends accept these and which lose CAT to them cannot be determined
                  here: there is no serial rig on the dev box and CI cannot watch a pin
                  (NEEDS-BENCH, and rigctld_proc.rs says the same from its end). Both default to
                  `auto`, which is today's behaviour to the byte, so upgrading changes nothing. */}
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.rigControl.serialHandshake.label')}
                </span>
                <select disabled={locked('catSerialHandshake')} data-setting="catSerialHandshake"
                  className="settings-input"
                  value={form.catSerialHandshake ?? 'auto'}
                  onChange={(e) => update('catSerialHandshake', e.target.value)}
                >
                  <option value="auto">{t('settings.rigControl.serialHandshake.auto')}</option>
                  <option value="none">{t('settings.rigControl.serialHandshake.none')}</option>
                  <option value="hardware">
                    {t('settings.rigControl.serialHandshake.hardware')}
                  </option>
                  <option value="xonxoff">
                    {t('settings.rigControl.serialHandshake.xonxoff')}
                  </option>
                </select>
                {setAtStation('catSerialHandshake')}
                {editingOtherRadio && pickedRadio()}
                <span className="settings-hint">
                  {t('settings.rigControl.serialHandshake.hint')}
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.rigControl.pttLineState.label')}
                </span>
                <select disabled={locked('catPttLineState')} data-setting="catPttLineState"
                  className="settings-input"
                  value={form.catPttLineState ?? 'auto'}
                  onChange={(e) => update('catPttLineState', e.target.value)}
                >
                  <option value="auto">{t('settings.rigControl.pttLineState.auto')}</option>
                  <option value="untouched">
                    {t('settings.rigControl.pttLineState.untouched')}
                  </option>
                  <option value="low">{t('settings.rigControl.pttLineState.low')}</option>
                  <option value="high">{t('settings.rigControl.pttLineState.high')}</option>
                </select>
                {setAtStation('catPttLineState')}
                {pickedRadio()}
                <span className="settings-hint">
                  {t('settings.rigControl.pttLineState.hint')}
                </span>
              </label>
            </SettingsGroup>
          </SettingsSection>

          </>
          )}

          {tab === 'satellites' && (
            <SettingsSatellitesTab
              setForm={setForm}
              fold={fold}
              form={form}
              updateBool={updateBool}
              editingRadioId={editingRadioId}
              activeRadioId={activeRadioId}
              updateNum={updateNum}
              tleFetching={tleFetching}
              setTleFetching={setTleFetching}
              setTleStatus={setTleStatus}
              tleImporting={tleImporting}
              tleFileRef={tleFileRef}
              setTleImporting={setTleImporting}
              tleStatus={tleStatus}
            />
          )}

          {shows('antenna-gain') && (
            <SettingsSection id="antenna-gain" {...fold('antenna-gain')}>
              <legend>{t('settings.group.antenna')}</legend>
              <div className="settings-grid">
                <AntennaFields
                  inSettings
                  value={form}
                  onChange={(patch) => {
                    markDirty()
                    setForm((prev) => (prev ? { ...prev, ...patch } : prev))
                  }}
                />
              </div>
            </SettingsSection>
          )}

          {shows('rotator', 'amplifier', 'power', 'transmit-limits', 'who-may-transmit', 'rig-sharing', 'tci-share', 'other-logs') && (
            <SettingsRotatorAmpLimits
              radio={radio}
              form={form}
              markDirty={markDirty}
              setForm={setForm}
              fold={fold}
              rotOther={rotOther}
              setRotOther={setRotOther}
              setRotCustom={setRotCustom}
              rotCustom={rotCustom}
              update={update}
              updateNum={updateNum}
              updateBool={updateBool}
              locked={locked}
              setAtStation={setAtStation}
              thisRadio={thisRadio}
              savedRigModel={savedRef.current?.rigModel}
              goTo={goTo}
              parsecPresence={parsecPresence}
              freedv={freedv}
            />
          )}

          {/* ---- Audio ---- */}

          {/* ---- FT8 and FT4 — was "Operating", then "Digital (FT8/FT4)"; ~90% FT8 sequencing/decoder knobs ---- */}
          {tab === 'ft' && (
          <SettingsSection id="digital-ft8-ft4" {...fold('digital-ft8-ft4')} {...cards('digital-ft8-ft4')}>
            <legend>{t('settings.digital.legend')}</legend>
            {/* ⚠️ THE NEXT TWO SUB-GROUPS ARE DELIBERATELY NOT MIGRATED, and stay in English
                here until the transmit-path batch moves them. "Transmit & Sequencing" and
                "Auto-CQ & Caller Selection" are the FT-mode TX / timing / QSO-management
                surface — the T/R period, the TX watchdog, disable-after-73, double-click-arms-
                TX, the CQ budget, the blocked-caller list and the best-caller pick. (The tune
                timeout moved to Radio ▸ Transmit limits, #487.) Every label, hint and accessible name in them moves in its own batch with
                the stop-line sweeps re-run, deliberately, because WSJT-X parity here is a
                compatibility contract that cannot be checked in CI. Only the two group
                headings are in the catalog. Everything BELOW them —
                Logging Behavior, Decoder, Station Housekeeping — is in the catalog. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.digital.transmit.title')}</span>
              <div className="settings-grid">
                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">Transmit period — Tx 1st (even)</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.txEven}
                      className={`toggle${form.txEven ? ' on' : ''}`}
                      onClick={() => updateBool('txEven', !form.txEven)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help id="tx-first">
                    On = transmit in the even/1st T/R slots; off = odd/2nd. The two stations in a QSO
                    must pick <strong>opposite</strong> periods. Also on the top bar (Tx 1st / Tx 2nd).
                  </Help>
                </SettingsField>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">Disable TX after sending 73</span>
                    <button disabled={locked('disableTxAfter73')} data-setting="disableTxAfter73"
                      type="button"
                      role="switch"
                      aria-checked={form.disableTxAfter73 !== false}
                      className={`toggle${form.disableTxAfter73 !== false ? ' on' : ''}`}
                      onClick={() => updateBool('disableTxAfter73', form.disableTxAfter73 === false)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  {setAtStation('disableTxAfter73')}
                  <span className="settings-hint">
                    After your final 73 goes out, Enable TX drops — working the next station is a
                    deliberate arm (WSJT-X default). A CQ run is unaffected: it returns to CQ.
                  </span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">Double-click arms TX</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.doubleClickSetsTx !== false}
                      className={`toggle${form.doubleClickSetsTx !== false ? ' on' : ''}`}
                      onClick={() => updateBool('doubleClickSetsTx', form.doubleClickSetsTx === false)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    Double-clicking a station enables TX so the answer goes straight out (WSJT-X
                    "double-click on call sets Tx enable"). Off = you arm TX yourself each time.
                  </span>
                </div>

              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.digital.autoCq.title')}</span>
              <div className="settings-grid">
                <div className="settings-field">
                  <label>
                    <span className="settings-label">Stop CQ after N calls</span>
                    <input disabled={locked('cqMaxCalls')} data-setting="cqMaxCalls"
                      className="settings-input"
                      type="number"
                      min={1}
                      max={99}
                      value={form.cqMaxCalls ?? ''}
                      placeholder="keep calling"
                      onChange={(e) => updateNullableNum('cqMaxCalls', e.target.value, 1)}
                    />
                    {setAtStation('cqMaxCalls')}
                  </label>
                  <span className="settings-hint">
                    How many unanswered CQs before Nexus pauses. Default 8, then it waits and calls
                    again — a run that nobody answers stops holding the frequency. Blank = WSJT-X
                    behaviour: CQ repeats until you stop it, with the TX watchdog as the only
                    backstop. The Tempo chat CQ run always stops (default 10 unanswered) — this
                    number overrides that budget too.
                  </span>
                </div>

                <div className="settings-field">
                  <label>
                    <span className="settings-label">Wait before calling CQ again</span>
                    <input disabled={locked('cqPauseSecs')} data-setting="cqPauseSecs"
                      className="settings-input"
                      type="number"
                      min={0}
                      max={3600}
                      value={form.cqPauseSecs ?? ''}
                      placeholder="180"
                      onChange={(e) => updateNullableNum('cqPauseSecs', e.target.value, 0)}
                    />
                    {setAtStation('cqPauseSecs')}
                  </label>
                  <span className="settings-hint">
                    Seconds off the air after an unanswered run, before the next one starts.
                    Default 180 (three minutes). 0 = do not resume: the run just stops, which is
                    what happened before this setting existed. You are still LISTENING through the
                    pause — a station that calls you is worked as normal, and answering anyone
                    resets the count, so a busy run never pauses at all.
                  </span>
                </div>

                <SettingsField as="div">
                  <label>
                    <span className="settings-label">Blocked callsigns</span>
                    <input
                      className="settings-input"
                      type="text"
                      value={blockedText ?? (form.blockedCalls ?? []).join(' ')}
                      placeholder="none"
                      onChange={(e) => setBlockedText(e.target.value)}
                      onBlur={() => {
                        if (blockedText == null) return
                        const calls = blockedText
                          .split(/[\s,;]+/)
                          .map((c) => c.trim().toUpperCase())
                          .filter((c) => c.length > 0)
                        void apiSetBlockedCalls(calls)
                          .then(() => {
                            setForm((prev) => (prev ? { ...prev, blockedCalls: calls } : prev))
                            setBlockedText(null)
                          })
                          .catch(() => {})
                      }}
                    />
                  </label>
                  <Help id="never-answer">
                    Stations your auto-responder must never answer when they reply to your CQ —
                    they are passed over for the next caller, and shown dimmed (or hidden) in the
                    roster and Band Activity. Base call matched, so PD2BS also blocks PD2BS/P.
                    Alt-double-click any decode or roster row does the same thing. Saved as you
                    leave the field.
                  </Help>
                </SettingsField>

                <SettingsField as="div">
                  <label>
                    <span className="settings-label">Tempo chat: send cycles per message</span>
                    <input disabled={locked('chatMaxCycles')} data-setting="chatMaxCycles"
                      className="settings-input"
                      type="number"
                      min={1}
                      max={20}
                      value={form.chatMaxCycles ?? ''}
                      placeholder="3"
                      onChange={(e) => updateNullableNum('chatMaxCycles', e.target.value, 1)}
                    />
                    {setAtStation('chatMaxCycles')}
                  </label>
                  <span className="settings-hint">
                    A chat message transmits at most this many cycles, then shows "no ack" (tap the
                    bubble to re-send). Blank = 3 (TempoDeep uses 5). Never affects FT8/FT4.
                  </span>
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={form.chatImplicitAck ?? true}
                      onChange={(e) => updateBool('chatImplicitAck', e.target.checked)}
                    />
                    <span className="settings-label">Tempo chat: a reply counts as received</span>
                  </label>
                  <Help id="chat-implicit-ack">
                    When the station you messaged sends a complete message back, stop re-sending and
                    mark yours "confirmed" (works even when the other side isn't Nexus). A real ACK
                    still upgrades it to "Delivered ✓".
                  </Help>
                </SettingsField>

                <SettingsField as="div">
                  <label>
                    <span className="settings-label">Auto-CQ: drop a silent caller after N overs</span>
                    <input
                      className="settings-input"
                      type="number"
                      min={0}
                      max={99}
                      value={form.cqStallOvers ?? ''}
                      placeholder="3"
                      onChange={(e) => updateNullableNum('cqStallOvers', e.target.value, 0)}
                    />
                  </label>
                  <span className="settings-hint">
                    During an Auto-CQ run, if a station answers then goes silent, abandon it and
                    return to calling CQ after this many unanswered overs. Blank = 3; 0 = never
                    abandon (wait for you, like stock WSJT-X).
                  </span>
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label" id="settings-best-caller-label">Best caller (auto-CQ pick)</span>
                  <div className="settings-input-row">
                    <select
                      className="settings-input"
                      aria-labelledby="settings-best-caller-label"
                      value={form.bestCaller || 'first'}
                      onChange={(e) => update('bestCaller', e.target.value)}
                    >
                      <option value="first">First to answer (default)</option>
                      <option value="strongest">Strongest signal</option>
                      <option value="farthest">Farthest away</option>
                      <option value="cq_first">Prefer CQ callers</option>
                    </select>
                    <input
                      className="settings-input"
                      type="number"
                      inputMode="numeric"
                      value={form.bestCallerMinSnr ?? ''}
                      placeholder="min SNR dB (optional)"
                      onChange={(e) => updateNullableNum('bestCallerMinSnr', e.target.value, -30)}
                      aria-label="Minimum SNR (dB) to consider when picking the best caller"
                    />
                  </div>
                  <Help id="best-caller">
                    When several stations answer your CQ, which to work first.
                  </Help>
                </SettingsField>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.digital.logging.title')}</span>
              <div className="settings-grid">
                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.autoLog.label')}</span>
                    <button disabled={locked('autoLog')}
                      type="button"
                      role="switch"
                      aria-checked={form.autoLog}
                      className={`toggle${form.autoLog ? ' on' : ''}`}
                      onClick={() => updateBool('autoLog', !form.autoLog)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.autoLog.hint" />
                </SettingsField>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.promptToLog.label')}</span>
                    <button disabled={locked('promptToLog')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.promptToLog}
                      className={`toggle${form.promptToLog ? ' on' : ''}`}
                      onClick={() => updateBool('promptToLog', !form.promptToLog)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.digital.promptToLog.hint')}</span>
                </div>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.digital.reportsToComments.label')}
                    </span>
                    <button disabled={locked('logReportsToComments')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.logReportsToComments}
                      className={`toggle${form.logReportsToComments ? ' on' : ''}`}
                      onClick={() => updateBool('logReportsToComments', !form.logReportsToComments)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.reportsToComments.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.preferRrr.label')}</span>
                    {/* Tx4 as sent (components/tx4Final, WSJT-X's rule): a compound call off WSJT-X's short list
                        always sends RRR, so the switch reads on and is not the operator's to change. */}
                    <button
                      type="button"
                      role="switch"
                      disabled={rr73Refused(form.mycall)}
                      aria-checked={rr73Refused(form.mycall) || !!form.preferRrr}
                      className={`toggle${rr73Refused(form.mycall) || form.preferRrr ? ' on' : ''}`}
                      onClick={() => updateBool('preferRrr', !form.preferRrr)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.preferRrr.hint" />
                  <span className="settings-hint">
                    {rr73Refused(form.mycall)
                      ? t('settings.digital.preferRrr.compound', { call: form.mycall.trim().toUpperCase() })
                      : t('settings.digital.preferRrr.ft4')}
                  </span>
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.clearDxAfterLog.label')}</span>
                    <button disabled={locked('clearDxAfterLog')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.clearDxAfterLog}
                      className={`toggle${form.clearDxAfterLog ? ' on' : ''}`}
                      onClick={() => updateBool('clearDxAfterLog', !form.clearDxAfterLog)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.clearDxAfterLog.hint" />
                </SettingsField>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.digital.decoder.title')}</span>
              <div className="settings-grid">
                <JtdxDecoderFields form={form} setForm={setForm} markDirty={markDirty} locked={locked} decodeLoad={decodeLoad} />
                <SettingsField as="div">
                  <span className="settings-label">{t('settings.digital.decodeDepth.label')}</span>
                  {/* The chip row is a radio group whose accessible name IS the field label —
                      one entry, read twice, rather than two identical ones that could drift. */}
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.digital.decodeDepth.label')}
                  >
                    {([1, 2, 3] as const).map((d) => (
                      <button disabled={locked('decodeDepth')}
                        key={d}
                        type="button"
                        className={`theme-chip${(form.decodeDepth ?? 3) === d ? ' active' : ''}`}
                        aria-pressed={(form.decodeDepth ?? 3) === d}
                        onClick={() => {
                          markDirty()
                          setForm((prev) => (prev ? { ...prev, decodeDepth: d } : prev))
                        }}
                      >
                        {d === 1
                          ? t('settings.digital.decodeDepth.fast')
                          : d === 2
                            ? t('settings.digital.decodeDepth.normal')
                            : t('settings.digital.decodeDepth.deep')}
                      </button>
                    ))}
                  </div>
                  <Help k="settings.digital.decodeDepth.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label">{t('settings.digital.passband.label')}</span>
                  <div className="settings-input-row">
                    <label className="settings-inline-label">
                      <span>{t('settings.digital.passband.low')}</span>
                      <DraftNumberInput disabled={locked('decodeFLowHz')}
                        id="decode-flow"
                        className="settings-input"
                        inputMode="numeric"
                        min={200}
                        max={2900}
                        step={1}
                        value={form.decodeFLowHz ?? 200}
                        aria-label={t('settings.digital.passband.low.aria')}
                        onValue={(v) => {
                          markDirty()
                          setForm((prev) => (prev ? { ...prev, decodeFLowHz: Math.round(v) } : prev))
                        }}
                        onBlur={() => {
                          setForm((prev) => {
                            if (!prev) return prev
                            const lo = prev.decodeFLowHz ?? 200
                            const hi = prev.decodeFHighHz ?? 2900
                            if (lo >= hi) return { ...prev, decodeFLowHz: Math.min(lo, hi - 1) }
                            return prev
                          })
                        }}
                      />
                    </label>
                    <label className="settings-inline-label">
                      <span>{t('settings.digital.passband.high')}</span>
                      <DraftNumberInput disabled={locked('decodeFHighHz')}
                        id="decode-fhigh"
                        className="settings-input"
                        inputMode="numeric"
                        min={200}
                        max={4000}
                        step={1}
                        value={form.decodeFHighHz ?? 2900}
                        aria-label={t('settings.digital.passband.high.aria')}
                        onValue={(v) => {
                          markDirty()
                          setForm((prev) => (prev ? { ...prev, decodeFHighHz: Math.round(v) } : prev))
                        }}
                        onBlur={() => {
                          setForm((prev) => {
                            if (!prev) return prev
                            const lo = prev.decodeFLowHz ?? 200
                            const hi = prev.decodeFHighHz ?? 2900
                            if (hi <= lo) return { ...prev, decodeFHighHz: Math.max(hi, lo + 1) }
                            return prev
                          })
                        }}
                      />
                    </label>
                  </div>
                  <Help k="settings.digital.passband.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.apDecode.label')}</span>
                    <button disabled={locked('apDecode')}
                      type="button"
                      role="switch"
                      aria-checked={form.apDecode !== false}
                      className={`toggle${form.apDecode !== false ? ' on' : ''}`}
                      onClick={() => updateBool('apDecode', form.apDecode === false)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.apDecode.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.apCqOnly.label')}</span>
                    <button disabled={locked('apCqOnly')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.apCqOnly}
                      className={`toggle${form.apCqOnly ? ' on' : ''}`}
                      onClick={() => updateBool('apCqOnly', !form.apCqOnly)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.apCqOnly.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.singleDecode.label')}</span>
                    <button disabled={locked('singleDecode')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.singleDecode}
                      className={`toggle${form.singleDecode ? ' on' : ''}`}
                      onClick={() => updateBool('singleDecode', !form.singleDecode)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.singleDecode.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.eraseDecodesAfterBandChange.label')}</span>
                    <button disabled={locked('eraseDecodesAfterBandChange')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.eraseDecodesAfterBandChange}
                      className={`toggle${form.eraseDecodesAfterBandChange ? ' on' : ''}`}
                      onClick={() => updateBool('eraseDecodesAfterBandChange', !form.eraseDecodesAfterBandChange)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.eraseDecodesAfterBandChange.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.alternateErase.label')}</span>
                    <button disabled={locked('alternateEraseButton')}
                      type="button"
                      role="switch"
                      aria-checked={form.alternateEraseButton !== false}
                      className={`toggle${form.alternateEraseButton !== false ? ' on' : ''}`}
                      onClick={() => updateBool('alternateEraseButton', form.alternateEraseButton === false)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.alternateErase.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <span className="settings-label">{t('settings.digital.dxpedition.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.digital.dxpedition.label')}
                  >
                    {([
                      { value: 'none' as const, label: t('settings.digital.dxpedition.off') },
                      // ⚠️ "Hound" stays in the code: it is WSJT-X's own name for the calling
                      // side of a DXpedition QSO, a role token exactly as Fox is, and it names
                      // nothing once translated (i18n/index.ts, the invariant-token rule).
                      { value: 'hound' as const, label: 'Hound' },
                    ]).map((op) => (
                      <button
                        key={op.value}
                        type="button"
                        className={`theme-chip${(form.specialOp ?? 'none') === op.value ? ' active' : ''}`}
                        aria-pressed={(form.specialOp ?? 'none') === op.value}
                        onClick={() => {
                          markDirty()
                          setForm((prev) => prev ? { ...prev, specialOp: op.value } : prev)
                        }}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                  <Help k="settings.digital.dxpedition.hint" />
                </SettingsField>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.digital.housekeeping.title')}
              </span>
              <div className="settings-grid">
                {/* ⚠️ The beacon toggle is a CONFIGURATION control, not a transmit control: it
                    chooses whether the station announces itself, and it can neither key, unkey
                    nor stop anything. Same reading as the Drive slider — nothing in this
                    sub-group is on any cockpit's stop-line census. */}
                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.digital.journeyStreak.label')}
                    </span>
                    <button disabled={locked('journeyStreakEnabled')}
                      type="button"
                      role="switch"
                      aria-checked={!!form.journeyStreakEnabled}
                      className={`toggle${form.journeyStreakEnabled ? ' on' : ''}`}
                      onClick={() => updateBool('journeyStreakEnabled', !form.journeyStreakEnabled)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.journeyStreak.hint" />
                </SettingsField>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.beacon.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.beacon}
                      className={`toggle${form.beacon ? ' on' : ''}`}
                      onClick={() => updateBool('beacon', !form.beacon)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.digital.beacon.hint')}</span>
                </div>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.harq.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.harqEnabled}
                      className={`toggle${form.harqEnabled ? ' on' : ''}`}
                      onClick={() => updateBool('harqEnabled', !form.harqEnabled)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.harq.hint" />
                </SettingsField>

                <SettingsField as="div">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.digital.clockCheck.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.clockCheck}
                      className={`toggle${form.clockCheck ? ' on' : ''}`}
                      onClick={() => updateBool('clockCheck', !form.clockCheck)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <Help k="settings.digital.clockCheck.hint" />
                </SettingsField>

                {/* Units moved to Station ▸ Operator & Radio (#248) — it is app-wide. */}
              </div>
            </div>
          </SettingsSection>
          )}

          {tab === 'weaksignal' && (
            <SettingsWeakSignalTab
              fold={fold}
              cards={cards}
              tab={tab}
              form={form}
              updateNum={updateNum}
              updateBool={updateBool}
              locked={locked}
              setAtStation={setAtStation}
            />
          )}

          {tab === 'ft' && (
            <SettingsQuickReplies
              markDirty={markDirty}
              setForm={setForm}
              fold={fold}
              locked={locked}
              form={form}
            />
          )}

          {tab === 'phone' && (
            <SettingsPhoneTab
              form={form}
              audio={audio}
              fold={fold}
              cards={cards}
              update={update}
              updateBool={updateBool}
              audioLabel={audioLabel}
            />
          )}

          {tab === 'cw' && (
            <SettingsCwTab
              markDirty={markDirty}
              setForm={setForm}
              cwProfiles={cwProfiles}
              activeCwIdx={activeCwIdx}
              fold={fold}
              cards={cards}
              locked={locked}
              form={form}
              update={update}
              setAtStation={setAtStation}
              thisRadio={thisRadio}
              catCwUnprovenModels={catCwUnprovenModels}
              catCwNoMorseModels={catCwNoMorseModels}
              updateNum={updateNum}
              updateBool={updateBool}
              macroCountField={macroCountField}
              activeCwMacros={activeCwMacros}
            />
          )}

          {tab === 'keyboard' && (
            <SettingsKeyboardTab
              fold={fold}
              cards={cards}
              locked={locked}
              form={form}
              updateBool={updateBool}
              macroCountField={macroCountField}
              update={update}
              setAtStation={setAtStation}
              thisRadio={thisRadio}
              updateNum={updateNum}
              lowToneText={lowToneText}
              setLowToneText={setLowToneText}
            />
          )}

          {tab === 'js8' && (
            <SettingsJs8Tab
              markDirty={markDirty}
              setForm={setForm}
              updateNum={updateNum}
              fold={fold}
              cards={cards}
              form={form}
              updateBool={updateBool}
              locked={locked}
              setAtStation={setAtStation}
              update={update}
              audio={audio}
              audioLabel={audioLabel}
              paintedTheme={paintedTheme}
            />
          )}

          {tab === 'sstv' && (
            <SettingsSstvTab
              markDirty={markDirty}
              setForm={setForm}
              fold={fold}
              cards={cards}
              locked={locked}
              form={form}
              updateBool={updateBool}
              update={update}
            />
          )}

          {tab === 'aprs' && (
            <SettingsAprsTab
              markDirty={markDirty}
              setForm={setForm}
              fold={fold}
              cards={cards}
              form={form}
              updateNullableNum={updateNullableNum}
              update={update}
              updateBool={updateBool}
              updateNum={updateNum}
            />
          )}

          {tab === 'ft' && (
            <SettingsWorkingFrequencies
              markDirty={markDirty}
              setForm={setForm}
              setMhzDraft={setMhzDraft}
              form={form}
              fold={fold}
              mhzDraft={mhzDraft}
            />
          )}

          {tab === 'spots' && (
            <SettingsPounce
              fold={fold}
              form={form}
              update={update}
            />
          )}

          {shows('screen-reader') && (
            <SettingsAccessibility
              fold={fold}
              form={form}
              update={update}
            />
          )}

          {tab === 'spots' && (
            <SettingsAlerts
              markDirty={markDirty}
              setForm={setForm}
              fold={fold}
              form={form}
              updateBool={updateBool}
              updateNum={updateNum}
              update={update}
              locked={locked}
              setAtStation={setAtStation}
              driving={driving}
              alertEntityFilter={alertEntityFilter}
              setAlertEntityFilter={setAlertEntityFilter}
              alertEntityMatches={alertEntityMatches}
            />
          )}

          {/* The callbook sign-ins of this file are on Uploads and lookups, with the other services. */}
          {shows('logbook-display', 'callbook') && (
            <SettingsLogbookTab
              setForm={setForm}
              savedRef={savedRef}
              onSaved={onSaved}
              qrzPw={qrzPw}
              setQrzPw={setQrzPw}
              hamqthPw={hamqthPw}
              setHamqthPw={setHamqthPw}
              setLogin={setLogin}
              refreshCall={refreshCall}
              setRefreshingCall={setRefreshingCall}
              setRefreshCall={setRefreshCall}
              setCallbookCount={setCallbookCount}
              fold={fold}
              form={form}
              callCardHover={callCardHover}
              setCallCardHover={setCallCardHover}
              qsyWipe={qsyWipe}
              setQsyWipe={setQsyWipe}
              markDirty={markDirty}
              cards={cards}
              update={update}
              updateBool={updateBool}
              updateNum={updateNum}
              refreshingCall={refreshingCall}
              callbookCount={callbookCount}
              locked={locked}
              lotwFetching={lotwFetching}
              setLotwFetching={setLotwFetching}
              setLotwUsers={setLotwUsers}
              lotwUsers={lotwUsers}
              fccFetching={fccFetching}
              setFccFetching={setFccFetching}
              setFccStates={setFccStates}
              fccStates={fccStates}
              ctyFetching={ctyFetching}
              setCtyFetching={setCtyFetching}
              setCtyStatus={setCtyStatus}
              ctyStatus={ctyStatus}
            />
          )}

          {shows('connections') && (
            <SettingsConnections
              setQrzTest={setQrzTest}
              setSvcTest={setSvcTest}
              fold={fold}
              creds={creds}
              qrzTest={qrzTest}
              svcTest={svcTest}
              connLog={connLog}
              watched={watched}
            />
          )}

          {/* ---- Network integrations ---- */}
          {shows('wsjtx-udp', 'hrd-logging', 'spot-sources', 'propagation', 'fault-logs', 'qso-recording') && (
          <>
          <SettingsSection id="wsjtx-udp" {...fold('wsjtx-udp')}>
            <legend>{t('settings.group.wsjtx')}</legend>
            <div className="settings-grid">
              <div className="service-item">
                <span className="settings-featgroup-title service-name">{PROGRAM_NAMES.wsjtx}</span>
                <ServiceLine
                  target="wsjtx-udp"
                  name={PROGRAM_NAMES.wsjtx}
                  state={
                    form.wsjtxUdp && form.wsjtxUdpAcceptOtherComputers === true
                      ? { dot: 'warn', words: t('settings.serviceLine.othersTransmit') }
                      : programState(form.wsjtxUdp)
                  }
                >
                  <div className="settings-grid">
                  <SettingsField as="div">
                    <label className="settings-toggle">
                      {/* ⚠️ A label that is nothing but names — the program, the protocol and
                          the interface — so it is invariant and stays here, exactly as the
                          mode tab labels (Phone, CW, FT8 / FT4…) do. */}
                      <span className="settings-label">WSJT-X UDP API</span>
                      <button disabled={locked('wsjtxUdp')} data-setting="wsjtxUdp"
                        type="button"
                        role="switch"
                        aria-checked={form.wsjtxUdp}
                        className={`toggle${form.wsjtxUdp ? ' on' : ''}`}
                        onClick={() => updateBool('wsjtxUdp', !form.wsjtxUdp)}
                      >
                        <span className="toggle-knob" />
                      </button>
                    </label>
                    {setAtStation('wsjtxUdp')}
                    <Help k="settings.integrations.wsjtxUdp.hint" />
                  </SettingsField>

                  <SettingsField>
                    <span className="settings-label">{t('settings.integrations.udpAddr.label')}</span>
                    <input data-setting="wsjtxUdpAddr"
                      className="settings-input"
                      type="text"
                      value={form.wsjtxUdpAddr}
                      placeholder="127.0.0.1:2237"
                      onChange={(e) => update('wsjtxUdpAddr', e.target.value)}
                      disabled={locked('wsjtxUdpAddr') || (!form.wsjtxUdp)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {setAtStation('wsjtxUdpAddr')}
                    <Help k="settings.integrations.udpAddr.hint" />
                    {/* #498: a saved profile carries this address, so loading one replaces it. */}
                    <span className="settings-hint">
                      <T
                        k="settings.integrations.udpAddr.profiles"
                        tags={{
                          link: (
                            <button
                              type="button"
                              className="settings-linkbtn"
                              onClick={() => goTo('profiles')}
                            />
                          ),
                        }}
                      />
                    </span>
                  </SettingsField>

                  <div className="settings-field">
                    <label className="settings-toggle">
                      <span className="settings-label">
                        {t('settings.integrations.wsjtxUdpAccept.label')}
                      </span>
                      <button
                        disabled={locked('wsjtxUdpAcceptOtherComputers') || !form.wsjtxUdp}
                        data-setting="wsjtxUdpAcceptOtherComputers"
                        type="button"
                        role="switch"
                        aria-checked={form.wsjtxUdpAcceptOtherComputers === true}
                        className={`toggle${form.wsjtxUdpAcceptOtherComputers ? ' on' : ''}`}
                        onClick={() =>
                          updateBool('wsjtxUdpAcceptOtherComputers', !form.wsjtxUdpAcceptOtherComputers)
                        }
                      >
                        <span className="toggle-knob" />
                      </button>
                    </label>
                    {setAtStation('wsjtxUdpAcceptOtherComputers')}
                    <span className="settings-hint">{t('settings.integrations.wsjtxUdpAccept.hint')}</span>
                  </div>
                  </div>
                </ServiceLine>
              </div>

              <SettingsField>
                <span className="settings-label">
                  {t('settings.integrations.companionAddr.label')}
                </span>
                <input
                  className="settings-input"
                  value={form.companionAddr ?? ''}
                  onChange={(e) => update('companionAddr', e.target.value)}
                  placeholder="127.0.0.1:2237"
                  spellCheck={false}
                />
                <Help k="settings.integrations.companionAddr.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

          <SettingsSection id="hrd-logging" {...fold('hrd-logging')}>
            <legend>{t('settings.group.hrd')}</legend>
            <div className="settings-grid">
              <div className="service-item">
                <span className="settings-featgroup-title service-name">{PROGRAM_NAMES.hrd}</span>
                <ServiceLine
                  target="hrd-logging"
                  name={PROGRAM_NAMES.hrd}
                  state={programState(form.hrdLogging, radio?.hrdLinkUp)}
                >
                  <div className="settings-grid">
                  <SettingsField as="div">
                    <label className="settings-toggle">
                      <span className="settings-label">
                        {t('settings.integrations.hrdLogging.label')}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={form.hrdLogging}
                        className={`toggle${form.hrdLogging ? ' on' : ''}`}
                        onClick={() => updateBool('hrdLogging', !form.hrdLogging)}
                      >
                        <span className="toggle-knob" />
                      </button>
                    </label>
                    <Help k="settings.integrations.hrdLogging.hint" stays />
                  </SettingsField>

                  <SettingsField>
                    <span className="settings-label">{t('settings.integrations.hrdAddr.label')}</span>
                    <input
                      className="settings-input"
                      type="text"
                      value={form.hrdUdpAddr}
                      placeholder="127.0.0.1:2333"
                      onChange={(e) => update('hrdUdpAddr', e.target.value)}
                      disabled={!form.hrdLogging}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Help k="settings.integrations.hrdAddr.hint" />
                    {form.hrdLogging && radio?.hrdLinkUp != null && (
                      <span
                        className={`settings-hint ${radio.hrdLinkUp ? 'ok' : 'warn'}`}
                        style={{ color: radio.hrdLinkUp ? 'var(--state-good)' : 'var(--state-weak)' }}
                      >
                        {radio.hrdLinkUp
                          ? t('settings.integrations.hrd.linkUp')
                          : t('settings.integrations.hrd.linkDown', {
                              count: radio.hrdQueued ?? 0,
                            })}
                      </span>
                    )}
                  </SettingsField>
                  </div>
                </ServiceLine>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection id="spot-sources" {...fold('spot-sources')}>
            <legend>{t('settings.group.spotSources')}</legend>
            <div className="settings-grid">
              <div className="settings-field">
                <label className="settings-toggle">
                  {/* ⚠️ The reporting service's own name — invariant, like a callsign. */}
                  <span className="settings-label">PSK Reporter</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.pskreporter}
                    className={`toggle${form.pskreporter ? ' on' : ''}`}
                    onClick={() => updateBool('pskreporter', !form.pskreporter)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.integrations.pskreporter.hint')}
                </span>
                {/* A contest that allows spotting only over amateur RF (Winter Field Day)
                    pauses the reports while it runs, whatever this switch says. */}
                {form.fdActive && rulesetPreview?.spotsRfOnly && (
                  <span className="settings-hint">
                    {t('settings.integrations.pskreporter.rfOnly', { event: contestName(rulesetPreview.event) })}
                  </span>
                )}
              </div>

              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.integrations.clusterSpots.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.clusterEnabled}
                    className={`toggle${form.clusterEnabled ? ' on' : ''}`}
                    onClick={() => updateBool('clusterEnabled', !form.clusterEnabled)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.integrations.clusterSpots.hint" />
              </SettingsField>

              <SettingsFreedvList
                on={form.freedvList === true}
                onChange={(on) => updateBool('freedvList', on)}
              />

              <SettingsClusterNodes
                auto={form.clusterNodesAuto ?? true}
                onAutoChange={(auto) => updateBool('clusterNodesAuto', auto)}
                hosts={form.clusterHosts ?? []}
                onHostsChange={mutateClusterHosts}
                standings={clusterNodes}
              />
              <SettingsField>
                <span className="settings-label">
                  {t('settings.integrations.clusterSsid.label')}
                </span>
                <input
                  className="settings-input"
                  value={form.clusterSsid ?? ''}
                  onChange={(e) => update('clusterSsid', e.target.value)}
                  inputMode="numeric"
                  spellCheck={false}
                />
                <Help k="settings.integrations.clusterSsid.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

          <SettingsSection id="propagation" {...fold('propagation')}>
            <legend>{t('settings.integrations.propagation.title')}</legend>
            <div className="settings-grid">
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.integrations.openingWatch.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.openingRegional}
                    className={`toggle${form.openingRegional ? ' on' : ''}`}
                    onClick={() => updateBool('openingRegional', !form.openingRegional)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.integrations.openingWatch.hint" />
              </SettingsField>

              <SettingsField>
                <span className="settings-label">
                  {t('settings.integrations.propEngine.label')}
                </span>
                <select disabled={locked('propEngine')}
                  className="settings-input"
                  value={form.propEngine || 'p533'}
                  onChange={(e) => update('propEngine', e.target.value)}
                >
                  <option value="heuristic">
                    {t('settings.integrations.propEngine.heuristic')}
                  </option>
                  <option value="p533">{t('settings.integrations.propEngine.p533')}</option>
                </select>
                <Help k="settings.integrations.propEngine.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

          <SettingsSection id="fault-logs" {...fold('fault-logs')}>
            <legend>{t('settings.group.faultLogs')}</legend>
            <div className="settings-grid">
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.integrations.allTxt.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.writeAllTxt}
                    className={`toggle${form.writeAllTxt ? ' on' : ''}`}
                    onClick={() => updateBool('writeAllTxt', !form.writeAllTxt)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k={['settings.integrations.allTxt.hint', 'settings.integrations.allTxt.js8', 'settings.integrations.allTxt.path']}>
                  {t('settings.integrations.allTxt.hint')}
                  {/* JS8Call's one "write logs" switch covers its DIRECTED.TXT too. */}
                  {' '}
                  {t('settings.integrations.allTxt.js8')}
                  {allTxtPath && (
                    <>
                      {' '}
                      <T
                        k="settings.integrations.allTxt.path"
                        tags={{ code: <code /> }}
                        vals={{ path: allTxtPath }}
                      />
                    </>
                  )}
                </Help>
                {/* From afar Reveal would open the station's file manager on the station's
                    screen, so the file is saved to this computer instead. */}
                {drivesAnotherStation() ? (
                  <ShackFilesSave folder="allTxt" className="settings-linkbtn" />
                ) : (
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() => {
                      revealAllTxt().catch(() => {})
                    }}
                  >
                    {t('settings.integrations.allTxt.reveal')}
                  </button>
                )}
              </SettingsField>

              {/* The diagnostic log has no toggle — it is written from the first moments of
                  startup, deliberately, because the failures worth diagnosing are the early
                  ones. That is exactly why it needs a line HERE: it was the one
                  operator-facing artefact nothing in the interface named, on a file we ask
                  people to send us when something goes wrong.

                  #101 (akhepcat) asked for a way to turn it off, and the answer is no —
                  ruled 2026-09-07 and written into the hint below rather than left as a
                  silent “Always on”. A log that can be switched off is missing on exactly
                  the run that needed it, and the switch would have to live in a settings
                  file the failing launch may never have reached. The tier that IS
                  switchable is the field underneath. */}
              <div className="settings-field">
                <span className="settings-label">Diagnostic log</span>
                <span className="settings-hint">
                  Always on, and there is no switch for it — by design. The runs worth
                  diagnosing are the ones that die during startup, before any setting has been
                  read, so a log you could turn off would be missing on precisely the launch
                  you needed it for. It is a plain-text record of what Nexus did — startup
                  steps, the CAT and audio device open, updater checks, and any failure — so a
                  “it won’t start” or “it stopped decoding” report has something to look at.
                  Passwords, API keys and tokens are masked before anything is written. To send
                  this to us, use Help ▸ Report a problem: it removes your account name,
                  callsigns, location and other people’s messages first. Bounded to two
                  files, about 8 MB in total, so it cannot grow without limit. What you can turn on and off is the extra
                  detail below; there is no command-line switch for either.
                  {diagLogPath && (
                    <>
                      {' '}Saved at <code>{diagLogPath}</code>.
                    </>
                  )}
                </span>
                <button
                  type="button"
                  className="settings-linkbtn"
                  onClick={() => {
                    revealDiagLog().catch(() => {})
                  }}
                >
                  Reveal in folder
                </button>
                {onReportProblem && (
                  <button type="button" className="settings-linkbtn" onClick={onReportProblem}>
                    {t('report.settings.button')}
                  </button>
                )}
              </div>

              {/* The DEBUG tier. Deliberately a SEPARATE field under the log rather than a
                  line in its hint: it is a session switch an operator is talked into by us
                  ("turn this on and send me the log"), not a preference, and it should read
                  as the exception it is. Applies live — no restart — because whatever is
                  being chased is usually happening right now. */}
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">Extra detail in the diagnostic log</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.diagDebugLog}
                    className={`toggle${form.diagDebugLog ? ' on' : ''}`}
                    onClick={() => updateBool('diagDebugLog', !form.diagDebugLog)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k="settings.station.debugLog.meterStats">
                  Records when each transmission keys and unkeys, and per-period decode counts. Leave
                  this OFF for normal operating — it is for a session where something is being
                  chased, and the extra volume shortens how far back the log reaches. The log
                  says at the top when it was on. {t('settings.station.debugLog.meterStats')}
                </Help>
                <SmeterStatsLine />
              </SettingsField>

              {/* Record CAT traffic: a session switch like the one above, but never a setting.
                  The backend owns the state (it turns itself off), so the switch shows it. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.integrations.catTrace.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={catTraceOn}
                    className={`toggle${catTraceOn ? ' on' : ''}`}
                    onClick={() =>
                      void withErrorToast(
                        () => catTrace(!catTraceOn),
                        t('settings.integrations.catTrace.failed'),
                      ).then((secs) => {
                        if (secs !== null) setCatTraceLeft(secs) // null: the failure is toasted
                      })
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {catTraceOn
                    ? t('settings.integrations.catTrace.recording', {
                        count: Math.ceil(catTraceLeft / 60),
                      })
                    : t('settings.integrations.catTrace.hint')}
                </span>
              </div>

              <SettingsField>
                <span className="settings-label">
                  {t('settings.integrations.saveWav.label')}
                </span>
                <select
                  className="settings-input"
                  value={form.saveWav || 'none'}
                  onChange={(e) => update('saveWav', e.target.value)}
                >
                  <option value="none">{t('settings.integrations.saveWav.none')}</option>
                  <option value="decodes">{t('settings.integrations.saveWav.decodes')}</option>
                  <option value="all">{t('settings.integrations.saveWav.all')}</option>
                </select>
                <Help k="settings.integrations.saveWav.hint" />
              </SettingsField>
            </div>
          </SettingsSection>

          <SettingsSection id="qso-recording" {...fold('qso-recording')}>
            <legend>{t('settings.group.recordings')}</legend>
            <div className="settings-grid">
              <SettingsField as="div">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.integrations.qsoWav.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.saveQsoWav}
                    className={`toggle${form.saveQsoWav ? ' on' : ''}`}
                    onClick={() => updateBool('saveQsoWav', !form.saveQsoWav)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <Help k={['settings.integrations.qsoWav.hint', 'settings.integrations.qsoWav.path']}>
                  {t('settings.integrations.qsoWav.hint')}
                  {recordingsPath && (
                    <>
                      {' '}
                      <T
                        k="settings.integrations.qsoWav.path"
                        tags={{ code: <code /> }}
                        vals={{ path: recordingsPath }}
                      />
                    </>
                  )}
                </Help>
                {/* From afar Reveal would open the station's file manager on the station's
                    screen, so the file is saved to this computer instead. */}
                {drivesAnotherStation() ? (
                  <ShackFilesSave folder="recordings" className="settings-linkbtn" />
                ) : (
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() => {
                      revealRecordings().catch(() => {})
                    }}
                  >
                    {t('settings.integrations.qsoWav.reveal')}
                  </button>
                )}
              </SettingsField>
            </div>
          </SettingsSection>
          </>
          )}

          {shows('dxkeeper', 'adif-tcp', 'n3fjp', 'n1mm', 'confirmations') && (
            <SettingsLogPrograms
              creds={creds}
              setN3fjpTest={setN3fjpTest}
              form={form}
              lotwSyncing={lotwSyncing}
              eqslSyncing={eqslSyncing}
              cloudlogPicked={cloudlogPicked}
              setCloudlogStationsBusy={setCloudlogStationsBusy}
              setCloudlogStationsError={setCloudlogStationsError}
              setCloudlogStations={setCloudlogStations}
              setCloudlogPicked={setCloudlogPicked}
              lotwPw={lotwPw}
              setLotwPw={setLotwPw}
              setLotwSyncing={setLotwSyncing}
              saveLogin={saveLogin}
              setLogin={setLogin}
              answering={answering}
              withActiveRadioConfig={withActiveRadioConfig}
              onSaved={onSaved}
              eqslPw={eqslPw}
              setEqslPw={setEqslPw}
              updateBool={updateBool}
              setEqslSyncing={setEqslSyncing}
              qrzKey={qrzKey}
              setQrzKey={setQrzKey}
              setQrzSyncing={setQrzSyncing}
              clublogPw={clublogPw}
              setClublogPw={setClublogPw}
              hrdlogCode={hrdlogCode}
              setHrdlogCodeField={setHrdlogCodeField}
              wrlKey={wrlKey}
              setWrlKeyField={setWrlKeyField}
              rbToken={rbToken}
              setRbTokenField={setRbTokenField}
              cloudlogKey={cloudlogKey}
              setCloudlogKeyField={setCloudlogKeyField}
              fold={fold}
              update={update}
              updateNum={updateNum}
              radio={radio}
              markDirty={markDirty}
              setForm={setForm}
              n3fjpTest={n3fjpTest}
              cards={cards}
              locked={locked}
              setAtStation={setAtStation}
              qrzSyncing={qrzSyncing}
              watched={watched}
              clublogKeyShown={clublogKeyShown}
              setClublogKeyShown={setClublogKeyShown}
              cloudlogStationsBusy={cloudlogStationsBusy}
              cloudlogStationsError={cloudlogStationsError}
              cloudlogStations={cloudlogStations}
            />
          )}

          {tab === 'contesting' && (
            <SettingsContestingTab
              setClubFwBusy={setClubFwBusy}
              setClubFwNote={setClubFwNote}
              setClubFw={setClubFw}
              updateBool={updateBool}
              setAssistLog={setAssistLog}
              markDirty={markDirty}
              setForm={setForm}
              setFdJoinNote={setFdJoinNote}
              setPosNameInvalid={setPosNameInvalid}
              savedRef={savedRef}
              revealJoinLine={revealJoinLine}
              setFdJoinsSaved={setFdJoinsSaved}
              onSaved={onSaved}
              setError={setError}
              fieldDay={fieldDay}
              rulesetPreview={rulesetPreview}
              setOverVia={setOverVia}
              setOverOffer={setOverOffer}
              stopTurnOff={stopTurnOff}
              form={form}
              fdJoinsSaved={fdJoinsSaved}
              contestView={contestView}
              runningEvent={runningEvent}
              pickedEvent={pickedEvent}
              setContestView={setContestView}
              openTarget={openTarget}
              update={update}
              fold={fold}
              setPickerOpen={setPickerOpen}
              eventWindows={eventWindows}
              pickedContest={pickedContest}
              adoptSaved={adoptSaved}
              pickerOpen={pickerOpen}
              setSetupOpen={setSetupOpen}
              setOwnNote={setOwnNote}
              setSetupEdit={setSetupEdit}
              ownNote={ownNote}
              pickReadsSection={pickReadsSection}
              locked={locked}
              pickSent={pickSent}
              assistLog={assistLog}
              scpStatus={scpStatus}
              scpBusy={scpBusy}
              setScpBusy={setScpBusy}
              setScpStatus={setScpStatus}
              historyStatus={historyStatus}
              historyBusy={historyBusy}
              historyFileRef={historyFileRef}
              setHistoryStatus={setHistoryStatus}
              setHistoryBusy={setHistoryBusy}
              cwProfiles={cwProfiles}
              activeCwIdx={activeCwIdx}
              activeCwMacros={activeCwMacros}
              esmRttySet={esmRttySet}
              setEsmRttySet={setEsmRttySet}
              posNameInvalid={posNameInvalid}
              clubFw={clubFw}
              clubFwBusy={clubFwBusy}
              clubFwNote={clubFwNote}
              setAtStation={setAtStation}
              fdScanBusy={fdScanBusy}
              setFdScanBusy={setFdScanBusy}
              setFdScan={setFdScan}
              fdScan={fdScan}
              fdJoinNote={fdJoinNote}
              joinRefusalRef={joinRefusalRef}
              clubLink={clubLink}
              joinLineRef={joinLineRef}
              fdBoard={fdBoard}
              fdRules={fdRules}
              fdRulesFailed={fdRulesFailed}
              driving={driving}
              setFdRules={setFdRules}
              fdRulesFetching={fdRulesFetching}
              setFdRulesFetching={setFdRulesFetching}
              setFdRulesFailed={setFdRulesFailed}
            />
          )}

          </SettingsPageContext.Provider>
          </div>
          </>}
        </div>
        {/* THE STATUS COLUMN, from lg on a tab with live read-outs (Radio, Services): what StatusSlot
            draws there. Scrolls on its own; nothing in it is covered. */}
        {statusOn && <aside className="settings-status" aria-label={t('settings.status.aria')} ref={setStatusEl} />}
        </div>
        </SettingsChangedMarks>
        </SettingsStatusPane.Provider>

        {(refused !== null || notStored.length > 0) && (
          <div className="settings-refusals">
            {refused !== null && <span className="settings-error" role="alert">{refused}</span>}
            {notStored.map((e) => (
              <span className="settings-error" role="alert" key={connLine(e)}>{e.message}</span>
            ))}
            <button
              type="button"
              className="settings-refresh"
              onClick={() => {
                setRefused(null)
                for (const e of notStored) dismissedLines.add(connLine(e))
                redraw((n) => n + 1)
              }}
            >
              {t('common.dismiss')}
            </button>
          </div>
        )}
        <div className="settings-actions">
          {/* Warnings from the last save. They did NOT block it -- the save went through -- so
              they are stated once and left visible rather than interrupting. An operator whose
              setup is unusual but correct must be able to read them and carry on. */}
          {rigChecks
            .filter((c) => c.level === 'warning')
            .map((c) => (
              <span className="settings-warn" role="status" key={c.message}>
                {c.message}
              </span>
            ))}
          {error && <span className="settings-error" role="alert">{error}</span>}
          <SaveBar />
        </div>
      </form>
      </StationHealthProvider>
      </SettingsSaving.Provider>
    </section>
    </SettingsLanding.Provider>
    </SettingsHelpTarget.Provider>
    </SettingsHelpAlways.Provider>
    </SettingsOpenTarget.Provider>
  )
}

