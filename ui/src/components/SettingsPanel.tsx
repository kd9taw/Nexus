import { localizeRefusal } from '../radioRefusal'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RemoteStation } from '../remote-native/RemoteStation'
import { ConnectEntry } from '../lan/ConnectEntry'
import { LanStation } from '../remote-native/LanStation'
import { isStreamInput } from '../remote-native/stream-input'
import { useStreamWatched } from '../remote-native/stream-watched'
import { BetaNote } from '../remote-web/BetaNote'
import { SAT_VFO_MAPS } from '../features/satVfo'
import { JS8_ALL_SPEEDS_MASK, JS8_SPEED_LIST, JS8_UNJOINABLE_GROUPS } from '../js8Vocab'
import { Js8ComposeSettings } from './Js8ComposeSettings'
import { js8CqTextRefused } from '../js8Compose'
import { confirmDialog } from '../confirm'
import { Js8FrequencySettings } from './Js8FrequencySettings'
import { DraftNumberInput } from './DraftNumberInput'
import { JtdxDecoderFields } from './JtdxDecoderFields'
import { checkRigForm, blocks, netRigctlSerialPort, dataModePickerShown, APRS_DATA_FM_MODELS, ICOM_LAN_MODELS, NATIVE_CIV_MODELS, NO_CAT_PTT_TRANSCEIVERS, nativeCivBlockedReason, civAddrFieldShown, parseCivAddr, type RigCheck } from '../rigFormChecks'
import {
  confirmSatUplink,
  clearDataFolder,
  exportSettingsBundle,
  getDataFolder,
  setDataFolder,
  pickDataFolder,
  isTauri,
  fdDiscoverEvents,
  fdScoreboardStatus,
  clubFirewallStatus,
  clubFirewallPress,
  connectWebStatus,
  type FdScoreboardStatus,
  type ConnectWebStatus,
  resetSettings,
  importSettingsBundle,
  saveTextToDownloads,
  saveTextAs,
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
  RoutingRule,
  Settings,
  DataFolderInfo,
} from '../types'
import {
  clearCloudlogKey,
  clearClublogPassword,
  clearEqslPassword,
  clearHamqthPassword,
  clearHrdlogCode,
  clearLotwPassword,
  clearIcomLanPassword,
  icomLanPasswordSaved,
  setIcomLanPassword,
  clearQrzLogbookKey,
  clearQrzPassword,
  detectRigs,
  downloadEqslReport,
  downloadLotwReport,
  resetLotwCursor,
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
  setCloudlogKey,
  setClublogPassword,
  setEqslPassword,
  setHamqthPassword,
  setHrdlogCode,
  setWrlKey,
  clearWrlKey,
  exportGeneralLog,
  setLotwPassword,
  setQrzLogbookKey,
  setQrzPassword,
  uploadBacklog,
  AT_SHACK_ONLY,
  setRepeaterbookToken,
  setRxGain,
  setSettings,
  setTxLevel,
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
  tciServerDisconnect,
  qrzTestConnection,
  lotwTestConnection,
  eqslTestConnection,
  clublogTestConnection,
  syncQrz,
  n3fjpTestConnection,
  callbookRefresh,
  callbookCacheCount,
  callbookCacheClear,
} from '../api'
import { pushToast, withErrorToast } from '../toast'
import { popupCornerOf } from '../features/popupCorner'
import {
  SOUND_IDS,
  SOUND_TONES,
  SOUND_VOLUME_MAX_PCT,
  soundToneOf,
  soundVolumePctOf,
  type SoundId,
  type SoundTone,
} from '../alerts'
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
import { setLocale, t, type MessageKey } from '../i18n'
import { catDetailText } from '../features/catDetail'
import { LOCALE_NATIVE_NAME, localeChoices, useLocale } from '../i18n/useLocale'
import { LocaleBetaNote } from './LocaleBetaNote'
import { T } from '../i18n/T'
import { clubSyncRefusalText, contestSendsPower, contestClubRefusal, contestName, contestRoleWords, isFieldDay } from '../fdEvent'
import { ADDR_SEP, clubLinkLines, FIND_CLUB_EVENTS_SECS } from '../features/clubLink'
import {
  CLUB_SEARCH_PORT,
  clubFirewallLines,
  clubFirewallPressLine,
  clubFirewallRefusalLine,
} from '../features/clubFirewall'

// The Connections rows with a read-only Test (beside QRZ Logbook's own), by row id. Each signs in
// with the stored credentials and reads; none uploads or changes anything on the service. Each verb
// is read when its Test runs, not when this module loads (a test that mocks `../api` with a fixed
// list of verbs would otherwise fail on import).
const SERVICE_TESTS: Record<string, () => Promise<string>> = {
  lotw: () => lotwTestConnection(),
  eqsl: () => eqslTestConnection(),
  clublog: () => clublogTestConnection(),
}

// A failed N3FJP Test, worded. The failures the backend can explain arrive as a CODE and the
// words (and what to do next) are ours, so they read in the operator's language. Any other
// failure shows the backend's own text, because an unknown failure must not be dressed up as a
// known one.
function n3fjpTestFailure(said: string): string {
  switch (said) {
    case 'n3fjpNoHost':
      return t('settings.n3fjp.test.noHost')
    case 'n3fjpRefused':
      return t('settings.n3fjp.test.refused')
    case 'n3fjpUnreachable':
      return t('settings.n3fjp.test.unreachable')
    case 'n3fjpHostNotFound':
      return t('settings.n3fjp.test.hostNotFound')
    default:
      return said
  }
}

/** The Cabrillo `CATEGORY-OPERATOR` tokens, in the order a sponsor's template lists
 *  them. INVARIANT: each goes into the file verbatim, so none is ever translated and
 *  none is ever locale-formatted. Mirrors `contest::OperatorCategory`; a token this
 *  list gains that Rust does not know is refused there rather than defaulted, because
 *  the header is a CLAIM about the entry. */
const CABRILLO_OPERATOR_CATEGORIES = ['SINGLE-OP', 'MULTI-OP', 'CHECKLOG'] as const
/**
 * ⭐ The other three `CATEGORY-*` axes, as Cabrillo's own tokens.
 *
 * ⚠️ **Sweepstakes sends these ON THE AIR.** Its PRECEDENCE letter is the entry's
 * category restated (SS-Rules v2.1 §4.2 — Q/A/B by power, U when assisted, M multi-op,
 * S school club), so an undeclared axis is not a blank header, it is a session Nexus
 * refuses to start rather than transmit a category nobody claimed.
 *
 * `''` leads each list and means UNDECLARED. It is not a default: for the two Field Day
 * events nothing reads these, and for Sweepstakes the refusal names what to pick.
 *
 * ⚠️ INVARIANT — the tokens are never translated. They go into the Cabrillo file
 * verbatim, exactly like the operator categories above.
 */
const CABRILLO_POWER_CATEGORIES = ['', 'HIGH', 'LOW', 'QRP'] as const
const CABRILLO_ASSISTED_CATEGORIES = ['', 'NON-ASSISTED', 'ASSISTED'] as const
const CABRILLO_STATION_CATEGORIES = ['', 'SCHOOL'] as const
import { loadProfiles, mergeProfile, saveProfile, deleteProfile, type Profile } from '../profiles'
import {
  getAssistanceJournal,
  getConnectionLog,
  getCredentialsStatus,
  CREDENTIALS_CHANGED,
  setUnassistedMode,
  setBetaUpdates,
  setLaunchAtLogin,
  setLogbookColumns,
} from '../api'
import { forgetLegacyMoreColumns } from '../features/logColumns'
import { AssistanceNote } from './AssistanceNote'
import { SoundsOffNote } from './SoundsOffNote'
import { SharedLogSettings } from './SharedLogSettings'
import { clearCallHistory, getCallHistoryStatus, getScpStatus, importCallHistory, scpEnsure } from '../api'
import type { CallHistoryStatus, ScpStatus } from '../types'
import { CONTEST_LISTS_CHANGED } from '../features/contestLists'
import { fmtUtc } from '../features/logQuery'
import { programLabel } from '../features/logIntake'
import { EsmRolePicker } from './EsmRolePicker'
import {
  CW_BUILT_IN_ROLES,
  RTTY_SET_ROLES,
  VOICE_KEYS,
  VOICE_SLOT_ROLES,
  cwBuiltInRoles,
  esmVoiceSlots,
  type EsmRoleMap,
} from '../features/esmRoles'
import {
  MACRO_COUNTS,
  MACRO_KEYS,
  macroCount,
  macroKeyCaption,
  macroSetId,
  type MacroCount,
  type MacroSetId,
} from '../features/macroSets'
import { macroSlotName } from '../features/macroSlotWords'
import { cwVisibleMacros } from '../features/cwMacros'
import { resolveRttySet } from '../features/rttyMacros'
import { fetchLotwUsers, getLotwUsersStatus, type LotwUsersStatus } from '../api'
import { getDxccEntityNames } from '../api'
import { CONTINENT_CODES } from '../features/dxccGeo'
import { continentName } from './CountryExclude'
import { fetchFccStates, getFccStatesStatus, type FccStatesStatus } from '../api'
import { fetchCty, getCtyStatus, type CtyStatus } from '../api'
import { fetchFdRules, getFdRulesStatus, setFdRulesAutoCheck, type FdRulesStatus } from '../api'
import { contestWindows, getFdRuleset, previewFdRuleset, type ContestWindow, type FdRulesetDto } from '../api'
import { locationWarningText } from '../features/contestLocation'
import { fetchTlesNow, getTleStatus, importTles, type TleStatus } from '../api'
import { tleRefreshMessage } from '../features/tleMessages'
import { elementBandParts } from '../features/elementBands'
import { discoverFlex } from '../api'
import { civDiagnosticLog, civDiagnosticStatus } from '../api'
import { catTrace, catTraceStatus } from '../api'
import { allTxtLocation, diagLogLocation, recordingsLocation, revealAllTxt, revealDiagLog, revealRecordings } from '../api'
import { drivesAnotherStation } from '../features/durableStore'
import { ShackFilesSave } from './ShackFilesSave'
import { getCloudlogStations, type CloudlogStation } from '../api'
import { findDaxDevices, flexDaxAudioMissing, isDaxPaired } from '../features/dax'
import { sayExportLacks } from '../features/exportLacks'
import type { AssistanceEvent, ClubFirewall, ClubLink, ConnEvent, CredStatus, DecodeLoad, FieldDayStatus, FreedvState, ParsecPresence } from '../types'
import { parsecStatusText, parsecSwitchPlacement } from '../features/parsecPresence'
import { connState, dotClass, stateLabel, whenText } from '../settings/connHealth'
import { cloudlogLocationMismatch } from '../settings/cloudlogLocation'
import { SettingsStation } from './SettingsStation'
import { SettingsClusterNodes } from './SettingsClusterNodes'
import { SettingsStreetMaps } from './SettingsStreetMaps'
import { OsnSettingsSection } from './OsnSettings'
import { markOsnHeardSeen } from '../shell/osnRule'
import { Js8ApiSettings } from './Js8ApiSettings'
import { TciServerSettings, sharePortClash } from './TciServerSettings'
import { getClusterNodes } from '../api'
import type { ClusterNodes } from '../types'
import { SetupHealth } from './SetupHealth'
import { ThemeSwitcher } from './ThemeSwitcher'
import { SettingsLooks } from './SettingsLooks'
import { PalettePicker } from './PalettePicker'
import { SettingsColours } from './SettingsColours'
import { SettingsHighlights } from './SettingsHighlights'
import type { PaletteRoleId, PaletteSelection } from '../features/paletteRoles'
import { LiveLevelMeter, LiveRxLevelDb } from './LiveMeters'
import { TxMeters } from './TxMeters'
import { WatchlistPanel } from './WatchlistPanel'
import { MiniSpectrum } from './MiniSpectrum'
import { SettingsGroup, SettingsOpenTarget } from './SettingsGroup'
import { SettingsSearch } from './SettingsSearch'
import { SettingsSectionList } from './SettingsSectionList'
import { SettingsStatusPane, StatusSlot } from './SettingsStatus'
import { useViewportClass, viewportAtLeast } from '../useViewport'
import { SettingsLicenses } from './SettingsLicenses'
import { ContestOverDialog, contestOverOffer, hasOffer, type ContestOverOffer } from './ContestOverDialog'
import { ContestSetupWizard, SETUP_KEYS } from './ContestSetupWizard'
import { ContestPicker } from './ContestPicker'
import { contestWhen } from './ContestPickList'
import { CustomContestActions } from './CustomContestBuilder'
import { customContest, enteredSlotLabel, enteredTyped, reloadCustomContests, useCustomContests } from '../features/customContests'
import { contestSummaryText } from './ContestView'
import { Js8HeartbeatSettings } from './Js8HeartbeatSettings'
import { Js8ListsSettings } from './Js8ListsSettings'
import { Js8PaneStyleSettings } from './Js8PaneStyleSettings'
import { pickJs8SoundFile } from '../api'
import { SECTION_BOX_KEYWORDS, SETTINGS_SECTIONS, resolveTarget, sectionById, sectionsForTab, tabById, type SettingsTabGroup, type SettingsTabId } from '../settings/registry'
import { EXPERIENCE_LEVELS, featurePreset, foldsSettings, screensTurnedOff, startsFolded, targetOpens } from '../settings/experience'
import { describeRadioRouting, ROUTE_MODES, ROUTE_MODE_LABEL, type RouteLine } from '../settings/describeRouting'
import { RadioSetupWizard } from './RadioSetupWizard'
import { ThisComputerAudio, useDriving } from './ThisComputerAudio'
import { changedSince, mergeKeyEdits, mergeListEdit, patchRadio, patchSettings } from '../settings/patch'
// The SSTV default-mode picker's rows. A pure module — importing them from SstvView would drag
// the cockpit's canvas/waterfall/api surface into every SettingsPanel test's `../api` mock.
import { FSK_ID_SECONDS_LABEL, SSTV_TX_MODES, TX_MODE_GROUPS } from '../sstvModes'
// The APRS channel list and the grid→channel derivation, shared with the APRS cockpit so the
// picker's options and the derived default can never name different numbers.
import { APRS_FREQS, BEACON_SYMBOLS, NORTH_AMERICA, aprsChannelForGrid } from '../aprsBeacon'
import type { FitRule, Scale, ScaleMode } from '../useScale'
import { MAIN_HOLD_WIDTH, SCALE_STEPS, autoFloor, fitScale, scaleCeiling } from '../useScale'
import type { Density } from '../useDensity'
import type { TextSize } from '../useTextSize'
import type { Theme, ThemeChoice } from '../useTheme'
import { skinOf, type SkinId } from '../features/skins'
import type { NightChoice } from '../useNight'
import type { Motion } from '../useMotion'
import { FT_PALETTE_SCOPE, getWaterfallPalette, setWaterfallPalette } from '../waterfallPalette'
import { appearanceIn, withAppearance, type Appearance } from '../features/appearanceBackup'
import { useLogbookGlobe } from '../features/logbookGlobe'
import { useReopenWindows } from '../features/windowReopen'
import { useCallCardHover } from '../features/callCardHover'
import { useQsyWipe } from '../features/qsyWipe'
import type { FeaturesApi } from '../useFeatures'
import { FEATURES, featureById, featureCategoryLabel, type FeatureCategory, type FeatureDef, type FeatureId } from '../features/registry'
import { PROFILE_LIST } from '../features/profiles'
import { SettingsLayoutRow } from './SettingsLayoutRow'
import { useLayout } from '../features/layout'
import { checkForUpdateManual } from '../features/updateCheck'
import { ARRL_SECTIONS_BY_DIVISION, RETIRED_SECTIONS } from '../features/arrlSections'

// Serial-port examples and walkthroughs are platform prose: a Mac's ports are /dev/cu.* and
// there is no Device Manager, so a "COM16" placeholder or a CP210x "Enhanced" label is a dead
// end there (mac QA audit, 2026-08-17). The check moved to the shared platform module when
// the modifier-chord labels needed it too.
import { IS_LINUX, IS_MAC, IS_WINDOWS } from '../platform'
import { renumberedTwin, showHiddenSpaces } from '../features/audioDeviceTwin'
import { ampPortIsNetwork, joinAmpAddress, KPA_NET_PORT, splitAmpAddress } from '../settings/ampAddress'
import { normaliseTyped, upperTyped } from '../typedInput'
import { IotaListSettings } from './Iota'
import { setTxMeterStyle, useTxMeterStyle } from '../txMeterStyle'
import { SLIDER_MAX, levelText, levelToSlider, sliderToLevel } from './listeningLevel'
import { rr73Refused } from './tx4Final'
import { displayLocalDateTime, displayUtcDay } from '../features/dateFormat'
import { SCALE_DIGITS_STEPS, asScaleDigitsPct } from '../features/scaleDigits'
import { SettingsDateFormat } from './SettingsDateFormat'
import { SettingsGraphicsCard } from './SettingsGraphicsCard'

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

/** Display order for the Features section's category groups. */
const FEATURE_CATEGORY_ORDER: FeatureCategory[] = [
  'Operate',
  'DX & Awards',
  'Propagation',
  'Contesting',
  'POTA/SOTA',
  'Logging',
  'System',
]

type FieldKey = keyof Settings

// #637, Spots & Alerts ▸ Alert sounds. Each sound is named by the label of its own on/off switch,
// in Alerts or in Accessibility, so the two places use one word for one sound.
function soundName(sound: SoundId): string {
  switch (sound) {
    case 'txState':
      return t('settings.accessibility.txRxEarcon.label')
    case 'decodeTick':
      return t('settings.accessibility.decodeTick.label')
    case 'cwTurn':
      return t('settings.accessibility.cwTurnSound.label')
    case 'logPrompt':
      return t('settings.accessibility.logPromptSound.label')
    case 'myCall':
      return t('settings.alerts.myCall.label')
    case 'newOne':
      return t('settings.alerts.newAlerts.label')
    case 'cq':
      return t('settings.alerts.cq.label')
    case 'pota':
      return t('settings.alerts.potaNewActivation.label')
  }
}
function toneName(tone: SoundTone): string {
  switch (tone) {
    case 'standard':
      return t('settings.sounds.tone.standard')
    case 'low':
      return t('settings.sounds.tone.low')
    case 'high':
      return t('settings.sounds.tone.high')
    case 'bright':
      return t('settings.sounds.tone.bright')
    case 'buzzer':
      return t('settings.sounds.tone.buzzer')
  }
}
// The four alerts whose beep has a switch of its own, apart from the alert's.
const SOUND_BEEP_SWITCHES = [
  { key: 'alertMyCallSound', sound: 'myCall' },
  { key: 'alertNewSound', sound: 'newOne' },
  { key: 'alertCqSound', sound: 'cq' },
  { key: 'potaNewActivationSound', sound: 'pota' },
] as const

// Flat ARRL/RAC section list + validity set for the Field Day section picker
// (spec §6). Derived once from the grouped universe; the datalist shows every
// section (code + name + division) and any typed value is validated against
// this set so an operator can only ship a real section in the Cabrillo log.
const FD_SECTION_OPTIONS = ARRL_SECTIONS_BY_DIVISION.flatMap((d) => d.sections)
const FD_SECTION_CODES = new Set(FD_SECTION_OPTIONS.map((s) => s.code))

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

// Standard EIA CTCSS (PL) tones, Hz — for the FM repeater-access tone picker.
const CTCSS_TONES = [
  67.0, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2,
  110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 162.2,
  167.9, 173.8, 179.9, 186.2, 192.8, 203.5, 210.7, 218.1, 225.7, 233.6, 241.8, 250.3,
]

const NUMERIC_KEYS: FieldKey[] = ['dialMhz', 'baud', 'ratedWatts', 'rigctldPort', 'rigModel', 'txWatchdogMin', 'catBrokerPort', 'freedvLogPort', 'tuneTimeoutSecs', 'aprsIsPort', 'aprsIsRadiusKm', 'aprsStationTtlMin', 'contestCqZone', 'contestItuZone']

/** Clamp a typed zone to `0..=max`, as the STRING `update` takes (0 = not set).
 *
 *  A zone is a small closed range — CQ 1–40, ITU 1–90 — and a number outside it is not a
 *  zone the operator meant, it is a typo that would go on the air inside an exchange.
 *  `<input type="number" max>` is advisory in every browser (typing past it is allowed;
 *  only the spinner respects it), so the clamp has to be here to exist at all. */
const clampZone = (raw: string, max: number): string => {
  if (raw.trim() === '') return '0'
  const n = Math.trunc(Number(raw))
  if (!Number.isFinite(n)) return '0'
  return String(Math.min(Math.max(n, 0), max))
}

/** The APRS SSID conventions (APRS spec appendix / the de-facto community list). Not enforced
 *  anywhere — an SSID is free-form 0..15 — but naming them is the difference between a number
 *  picker and a choice an operator can make.
 *
 *  The SSID is the stored value and is printed as it stands; what each one CONVENTIONALLY
 *  means is prose, so it is held as a catalog key and resolved when the row is rendered. */
const APRS_SSIDS: { ssid: number; labelKey: MessageKey }[] = [
  { ssid: 0, labelKey: 'settings.aprs.ssid.fixed' },
  { ssid: 1, labelKey: 'settings.aprs.ssid.genericSecondary' },
  { ssid: 2, labelKey: 'settings.aprs.ssid.generic' },
  { ssid: 3, labelKey: 'settings.aprs.ssid.generic' },
  { ssid: 4, labelKey: 'settings.aprs.ssid.generic' },
  { ssid: 5, labelKey: 'settings.aprs.ssid.phone' },
  { ssid: 6, labelKey: 'settings.aprs.ssid.satellite' },
  { ssid: 7, labelKey: 'settings.aprs.ssid.handheld' },
  { ssid: 8, labelKey: 'settings.aprs.ssid.boat' },
  { ssid: 9, labelKey: 'settings.aprs.ssid.mobile' },
  { ssid: 10, labelKey: 'settings.aprs.ssid.igate' },
  { ssid: 11, labelKey: 'settings.aprs.ssid.balloon' },
  { ssid: 12, labelKey: 'settings.aprs.ssid.tracker' },
  { ssid: 13, labelKey: 'settings.aprs.ssid.weather' },
  { ssid: 14, labelKey: 'settings.aprs.ssid.truck' },
  { ssid: 15, labelKey: 'settings.aprs.ssid.generic' },
]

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

/**
 * ⭐ THE SAME RULE, FOR ROTATORS — and the reason a quarter of the picker could not work.
 *
 * The rotator side shipped ONE app-wide 9600 (`default_rotator_baud()`, and a tooltip that said
 * "GS-232 default 9600" to every owner of every model), and `rotctld_args` forces it onto the
 * daemon as `-s <baud>` whenever a port is set — which OVERRIDES the backend's own declared
 * rate. Five of the thirteen real-hardware entries declare a single rate that is not 9600, so
 * they were shipped unable to talk to their controller: SPID Rot2Prog 600, SPID Rot1Prog 1200,
 * Idiom Press Rotor-EZ / Hy-Gain DCU-1 / Green Heron RT-21 4800. It reads to the operator as
 * "Nexus doesn't work with my rotator" — the 2026-08-18 field report — because the wrong line
 * rate looks exactly like dead hardware.
 *
 * The basis is the rig side's, unchanged: **only `serial_rate_min == serial_rate_max` is a
 * fact; a range is not.** The rows below are DERIVED from the bundled Hamlib by
 * `scripts/gen-hamlib-rotator-speeds.mjs` into `__fixtures__/hamlibRotatorSpeeds.json`, and
 * `SettingsPanel.rotpicker.test.tsx` fails on any row that is not `min == max` there, on any
 * rate that is not that value, and on any one-rate SERIAL rotator in the library with no row.
 * A row cannot be added from a manual.
 *
 * It covers the WHOLE library rather than the curated list, because "Other Hamlib model #…"
 * lets an operator type any number and a fixed-rate backend is fixed however it was chosen.
 */
export const ROT_FIXED_BAUD = new Map<number, number>([
  // Idiom Press / Hy-Gain / Green Heron / DF9GR — the rotorez family, all 4800
  [401, 4800], // Idiom Press Rotor-EZ
  [402, 4800], // Idiom Press RotorCard
  [403, 4800], // Hy-Gain DCU-1/DCU-1X
  [404, 4800], // DF9GR ERC
  [405, 4800], // Green Heron RT-21
  [406, 4800], // Hy-Gain DCU2/DCU3/YRC-1
  // SARtek
  [501, 1200], // SARtek-1
  // SPID — the two that are one-rate; MD-01/02 (903) declares 600..460800 and is left alone
  [901, 600], // Rot2Prog
  [902, 1200], // Rot1Prog
  // M2
  [1001, 9600], // RC2800
  [1002, 9600], // RC2800_EARLY_AZ
  [1003, 9600], // RC2800_EARLY_AZEL
  // Telescope mounts pressed into rotator service
  [1401, 9600], // Celestron NexStar
  [1801, 9600], // Meade LX200/Autostar
  // Prosistel
  [1701, 9600], // D azimuth
  [1702, 9600], // D elevation
  [1703, 9600], // Combi-Track az+el
  [1704, 9600], // D elevation CBOX az
  // The rest of the one-rate serial backends
  [2101, 9600], // SatEL
  [2201, 9600], // Radant AZ-1/AZV-1
  [2501, 9600], // FLIR PTU Serial
  [2601, 57600], // Apex Shared Loop
  [2801, 9600], // Sky-Watcher
])

/**
 * The baud to apply when rotator `modelNum` is picked, or `null` to leave the setting alone —
 * the rotator twin of [`baudForRig`], and the same rule: a listed rotator has exactly one rate,
 * so it gets it; an unlisted one has no fact behind it, so it is not touched.
 */
export const baudForRotator = (modelNum: number, currentBaud: number): number | null => {
  const only = ROT_FIXED_BAUD.get(modelNum)
  if (only === undefined || only === currentBaud) return null
  return only
}

/**
 * PstRotatorAz (YO3DMU), which takes its commands over UDP rather than a serial line. The entry
 * keeps Hamlib's number for it, model 3, but Nexus talks to PstRotatorAz itself
 * (`tempo_audio::pstrotator`), because Hamlib's backend garbles the bearing and has no stop. The
 * port box takes the program's address, 12000 on this machine by default ("UDP Control" in its
 * Setup), and its replies come back on that port + 1, which Nexus must be able to listen on.
 * Not prose: the address is the program's own default, a token.
 */
const PSTROTATOR = { model: 3, address: '127.0.0.1:12000', reply: '12001' } as const

/**
 * The curated rotator list. Model numbers and the `(az)` / `(az/el)` suffixes are checked
 * against the generated caps fixture by `SettingsPanel.rotpicker.test.tsx`, so neither can be
 * typed from a manual either.
 *
 * ⚠️ REMOVED, and it must not come back: **EA4TX ARS (1101/1102) is Hamlib's PARALLEL-PORT
 * backend** (`port: "parallel"` in the fixture — it declares no serial rate at all), and it was
 * offered here with a serial-port box and a baud. It could not work as presented, and the brand
 * label steered ARS-USB owners — whose box speaks GS-232 over USB — away from the entry that
 * does work. They belong on **GS-232 (generic)**, which now says so.
 *
 * ⚠️ THE SAME TRAP, CAUGHT BEFORE IT BIT (2026-08-29): **DF9GR's Easy-Rotor-Control V4 is
 * protocol-selectable** — its Service Tool sets GS-232B, GS-232A or DCU-1, and the vendor's
 * own manual tells program users "Baudrate 9600 and Protocol GS232B". Hamlib's eponymous ERC
 * backend (404) is the DCU-1 flavour at a FIXED 4800, so an ERC V4 owner following the
 * vendor's setup who picks the entry with their board's name on it gets a rotator that never
 * answers. Both labels now say which mode they are; the vendor-recommended path is model 603.
 *
 * ⭐ THE YAESU G-5500 IS NAMED ON ITS INTERFACES' ENTRIES, NOT BESIDE THEM (2026-09-29). Hamlib
 * has no G-5500 model because the rotator has no computer port: it is driven through a GS-232B or
 * GS-232A interface, or a GS-232 clone board, so the entry that works is that interface's model.
 * The setting stores ONE number and a <select> shows the first option carrying it, so a separate
 * "G-5500" entry saving 603 would be displayed as the other 603 entry after a save — the list
 * would name something the operator did not pick. The name leads each label, with the interface
 * straight after it, so a closed select too narrow for the whole label still shows both.
 *
 * ⭐ THE ONE ENTRY THAT IS NOT A SERIAL PORT (2026-09-30, #362): PstRotatorAz, model 3. Its
 * backend is UDP, and it can still work as presented, because the port box is rotctld's `-r`,
 * which takes an address too. So it names no axes (Hamlib declares az/el, PstRotatorAz turns
 * azimuth only), and it brings its own port placeholder and hint (`PSTROTATOR`).
 */
export const ROTATOR_MODELS: { model: number; label: string }[] = [
  {
    model: 603,
    label:
      'Yaesu G-5500 / G-5500DC — GS-232B interface (az/el); also any GS-232B, and ERC V4 in its recommended mode (9600)',
  },
  { model: 601, label: 'Yaesu G-5500 / G-5500DC — GS-232A interface (az/el); also any GS-232A' },
  { model: 602, label: 'GS-232 (generic, az/el) — GS-232 clone boards; also EA4TX ARS-USB, LVB, ST2' },
  { model: 605, label: 'Yaesu/Kenpro GS-23 (az/el)' },
  { model: 606, label: 'Yaesu/Kenpro GS-232 (az/el)' },
  { model: 607, label: 'AMSAT LVB Tracker (az/el)' },
  { model: 901, label: 'SPID Rot2Prog (az/el)' },
  { model: 902, label: 'SPID Rot1Prog (az)' },
  { model: 903, label: 'SPID MD-01/02, ROT2 mode (az/el)' },
  { model: 202, label: 'EasyComm II' },
  { model: 204, label: 'EasyComm III' },
  { model: 401, label: 'Idiom Press Rotor-EZ (az)' },
  { model: 403, label: 'Hy-Gain DCU-1/DCU-1X (az)' },
  { model: 406, label: 'Hy-Gain DCU2/DCU3/YRC-1 (az)' },
  { model: 404, label: 'DF9GR ERC, DCU-1 mode (az)' },
  { model: 405, label: 'Green Heron RT-21' },
  { model: 1001, label: 'M2 RC2800 (az/el)' },
  { model: 1701, label: 'Prosistel D (az)' },
  { model: 1703, label: 'Prosistel Combi-Track (az/el)' },
  { model: PSTROTATOR.model, label: 'PstRotatorAz / PstRotator (UDP)' },
  { model: 1, label: 'Dummy (testing — no hardware)' },
]

/** WSJT-X Split Operation choices (Settings ▸ Radio parity). The stored `value` is the token;
 * the label is WSJT-X's own wording for the choice and is prose, named by the hint beside it. */
const SPLIT_MODES: { value: NonNullable<Settings['splitMode']>; labelKey: MessageKey }[] = [
  { value: 'none', labelKey: 'settings.rigControl.split.none' },
  { value: 'rig', labelKey: 'settings.rigControl.split.rig' },
  { value: 'fakeit', labelKey: 'settings.rigControl.split.fakeit' },
]

// SAT_VFO_MAPS moved to features/satVfo.ts — the Satellites readiness rail
// mirrors this setting live, and the two surfaces must share ONE label list.

/** What the rotator does when a pass ends. The stored `value` is the token the backend reads;
 * only the LABEL is prose, so it resolves from the catalog at the call site. */
const ROT_POST_PASS: { value: string; labelKey: MessageKey }[] = [
  { value: 'stop', labelKey: 'settings.rotator.postPass.stop' },
  { value: 'park', labelKey: 'settings.rotator.postPass.park' },
  { value: 'ready', labelKey: 'settings.rotator.postPass.ready' },
]

/** One operator override of the working-frequency table. */
type WorkingFrequency = NonNullable<Settings['workingFrequencies']>[number]

/** The worldwide 60 m FT8 dial (#175) — `bandplan::SIXTY_M_FT8_WORLDWIDE_MHZ` on the Rust side, which
 *  the band button tunes for a non-US callsign. Shown beside the US row below. */
// SDRconnect as SDRplay ships it: on this computer, its WebSocket API on 5454. The same values as
// the backend's `default_sdrconnect_host` / `SDRCONNECT_DEFAULT_PORT` (settings.rs).
const SDRCONNECT_DEFAULT_HOST = '127.0.0.1'
const SDRCONNECT_DEFAULT_PORT = 5454

const SIXTY_M_FT8_WORLDWIDE_MHZ = 5.357

/** The stock WSJT-X working-frequency table, shown read-only for reference.
 * An override replaces the matching band+mode row; no overrides = stock. */
const STOCK_WORKING_FREQUENCIES: WorkingFrequency[] = [
  { band: '160m', mode: 'FT8', mhz: 1.84 },
  { band: '80m', mode: 'FT8', mhz: 3.573 },
  { band: '60m', mode: 'FT8', mhz: 5.3715 },
  { band: '40m', mode: 'FT8', mhz: 7.074 },
  { band: '30m', mode: 'FT8', mhz: 10.136 },
  { band: '20m', mode: 'FT8', mhz: 14.074 },
  { band: '17m', mode: 'FT8', mhz: 18.1 },
  { band: '15m', mode: 'FT8', mhz: 21.074 },
  { band: '12m', mode: 'FT8', mhz: 24.915 },
  { band: '10m', mode: 'FT8', mhz: 28.074 },
  { band: '6m', mode: 'FT8', mhz: 50.313 },
  { band: '4m', mode: 'FT8', mhz: 70.154 },
  { band: '2m', mode: 'FT8', mhz: 144.174 },
  { band: '70cm', mode: 'FT8', mhz: 432.065 },
  { band: '23cm', mode: 'FT8', mhz: 1296.174 },
  { band: '80m', mode: 'FT4', mhz: 3.575 },
  { band: '40m', mode: 'FT4', mhz: 7.0475 },
  { band: '30m', mode: 'FT4', mhz: 10.14 },
  { band: '20m', mode: 'FT4', mhz: 14.08 },
  { band: '17m', mode: 'FT4', mhz: 18.104 },
  { band: '15m', mode: 'FT4', mhz: 21.14 },
  { band: '12m', mode: 'FT4', mhz: 24.919 },
  { band: '10m', mode: 'FT4', mhz: 28.18 },
  { band: '6m', mode: 'FT4', mhz: 50.318 },
  { band: '2m', mode: 'FT4', mhz: 144.17 },
]

/** Bands offered in the override editor AND in the two band-routing surfaces (per-radio
 * coverage chips, routing-rule bands, the routing test) — the four lists share this one.
 * So it is not "the stock table's coverage": it must cover every stock row (or a row is
 * unreachable to override — 4 m was) plus every band a station might route a rig to.
 * 1.25 m is here for the routing half — no FT8/FT4 row exists upstream, but the band is
 * fully supported (`privileges::VHF` 222–225 all-mode from Technician up, `band_for_dial`,
 * `cw_activity_mhz`, native + Q65/JT65 channels) and a 1.25 m rig could not be declared.
 * The microwave rows (Batch 3): 33 cm's old exclusion rationale is gone — `band_for_dial`
 * names 902 MHz and the privilege table carries 902–928 — and 13 cm/6 cm/3 cm/1.25 cm join
 * for QO-100-class and terrestrial microwave stations (an IC-905 could not be declared).
 * 9 cm is offered for coverage/routing but carries NO US privilege segments (allocation
 * removed) — the picker shows it TX-locked for US classes, which is the honest answer.
 * Modes stay FT8/FT4 — the override table's own scope. */
export const FREQ_BANDS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '4m', '2m', '1.25m', '70cm', '33cm', '23cm', '13cm', '9cm', '6cm', '3cm', '1.25cm']
const FREQ_MODES = ['FT8', 'FT4']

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
  | 'station'
  | 'remote'
  | 'radio'
  | 'satellites'
  | 'phone'
  | 'cw'
  | 'ft'
  | 'weaksignal'
  | 'keyboard'
  | 'js8'
  | 'sstv'
  | 'aprs'
  | 'spots'
  | 'logbook'
  | 'services'
  | 'contesting'
  | 'appearance'
  | 'app'

//
// `label` is the ENGLISH source string and stays literal for the two parsers above. What the
// rail RENDERS is `labelKey` when there is one — and six tabs deliberately have none:
// **Phone, CW, FT8 / FT4, JS8, SSTV and APRS are mode names**, invariant technical tokens by the
// same rule that keeps 14.074 MHz out of the catalog, so they render from `label` unchanged in
// every language. Weak-signal and Keyboard modes are words, and are translated.
const SETTINGS_TABS: { id: SettingsTab; label: string; labelKey?: MessageKey }[] = [
  { id: 'station', label: 'Station', labelKey: 'settings.tabs.station' },
  { id: 'remote', label: 'Remote', labelKey: 'settings.tabs.remote' },
  { id: 'radio', label: 'Radio', labelKey: 'settings.tabs.radio' },
  { id: 'satellites', label: 'Satellites', labelKey: 'settings.tabs.satellites' },
  { id: 'phone', label: 'Phone' },
  { id: 'cw', label: 'CW' },
  { id: 'ft', label: 'FT8 / FT4' },
  { id: 'weaksignal', label: 'Weak-signal', labelKey: 'settings.tabs.weaksignal' },
  { id: 'keyboard', label: 'Keyboard modes', labelKey: 'settings.tabs.keyboard' },
  { id: 'js8', label: 'JS8' },
  { id: 'sstv', label: 'SSTV' },
  { id: 'aprs', label: 'APRS' },
  { id: 'spots', label: 'Spots & Alerts', labelKey: 'settings.tabs.spots' },
  { id: 'logbook', label: 'Logbook', labelKey: 'settings.tabs.logbook' },
  { id: 'services', label: 'Services', labelKey: 'settings.tabs.services' },
  { id: 'contesting', label: 'Contesting', labelKey: 'settings.tabs.contesting' },
  { id: 'appearance', label: 'Appearance', labelKey: 'settings.tabs.appearance' },
  { id: 'app', label: 'App', labelKey: 'settings.tabs.app' },
]

/** The last rules check's result as a line of Contest list and rules updates, or null for none:
 *  before any check, and for a file kept for the next start, which the "Update downloaded" line
 *  says while it is true (a result line would outlive the restart that applies it). A check that
 *  could not reach the server leaves no result (so an offline station sees no red line), and nor
 *  does the first of a file and signature that do not match (a check can land between a publish's
 *  two uploads); `failed` is a newer file that could not be kept on disk, and `failedInUse` one
 *  put in use that could not be kept, so it is in use only until Nexus restarts. */
function fdRulesResult(st: FdRulesStatus): string | null {
  const detail = st.lastDetail ?? ''
  switch (st.lastResult) {
    case 'current': return t('settings.fdRules.result.current')
    case 'installed': return t('settings.fdRules.result.installed')
    case 'waiting': return t('settings.fdRules.result.waiting', { detail })
    case 'refusedSignature': return t('settings.fdRules.result.refusedSignature', { detail })
    case 'refusedInvalid': return t('settings.fdRules.result.refusedInvalid', { detail })
    case 'failed': return t('settings.fdRules.result.notSaved', { detail })
    case 'failedInUse': return t('settings.fdRules.result.failedInUse', { detail })
    default: return null
  }
}

/** Marks each card in `scroller` taller than ~0.6 of the scroller's height `data-tall` (and clears
 *  the mark from the rest). Nothing is measured where nothing is laid out (a height of 0). */
function markTallCards(scroller: HTMLElement | null): void {
  const limit = (scroller?.clientHeight ?? 0) * 0.6
  if (!scroller || limit <= 0) return
  const cards = scroller.querySelectorAll<HTMLElement>(
    '.settings-cards > .settings-section:not([data-cards]), .settings-cards > .settings-section[data-cards] > *:not(legend):not(.settings-subsections), .settings-cards > .settings-section[data-cards] > .settings-subsections > .settings-section',
  )
  for (const el of cards) {
    const height = [...el.getClientRects()].reduce((sum, r) => sum + r.height, 0)
    const tall = height > limit
    if (tall !== el.hasAttribute('data-tall')) el.toggleAttribute('data-tall', tall)
  }
}

/** The tab list's four groups, in order, each with its word (read when drawn, so a language switch
 *  takes). Which tab is in which group is the registry's (`SettingsTabDef.group`). */
const TAB_GROUPS: { id: SettingsTabGroup; label: () => string }[] = [
  { id: 'station', label: () => t('settings.tabs.group.station') },
  { id: 'modes', label: () => t('settings.tabs.group.modes') },
  { id: 'logging', label: () => t('settings.tabs.group.logging') },
  { id: 'program', label: () => t('settings.tabs.group.program') },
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

/** Pick just the per-radio CAT/audio/PTT/rotator/native fields — the flat rig form and a radio
 * profile share these exact field names, so this serves BOTH directions: build the save patch
 * from the form, and load a radio's profile into the form (`{...form, ...radioPatch(profile)}`). */
/** The amplifier TX delay a typed value stands for: whole 10 ms steps from 0 to 500, and 0 for
 * anything that is not a number, so the form can only ever hold a value the radio loop takes. */
export function ampTxDelayFromInput(raw: string): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return 0
  return Math.min(500, Math.max(0, Math.round(n / 10) * 10))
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

/** The per-radio fields: the ones the rig form shows for ONE radio, which a save sends to that radio. */
const RADIO_FIELDS = Object.keys(radioPatch({})) as (keyof RadioProfilePatch)[]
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

/**
 * The Confirmations placeholders that are TOKENS rather than prose: a "localised" `rbuapp_`
 * prefix matches no token RepeaterBook issues. `lanRanges` is the address ranges the plain-http
 * note names (#378): addresses, written as an operator types them, interpolated into the prose
 * rather than left in it.
 */
const CONFIRMATION_EXAMPLES = {
  rbToken: 'rbuapp_…',
  lanRanges: '192.168.x.x, 10.x.x.x, 172.16–31.x.x, 127.x.x.x',
} as const

/**
 * Amplifier family tokens and their names.
 *
 * NOT prose. The values are the exact strings Rust stores
 * in `amp_model` ('' | 'spe' | 'kpa') and the labels are manufacturers' product names, which are
 * the same in every language — a translated "SPE Expert 1.3K-FA" names no amplifier anyone owns.
 * The one word that IS prose, "no amplifier", goes through the catalog.
 */
const AMP_FAMILIES = [
  { value: 'spe', label: 'SPE Expert 1.3K-FA / 1.5K-FA / 2K-FA' },
  { value: 'kpa', label: 'Elecraft KPA500 / KPA1500' },
] as const

/**
 * OmniRig's two rig slots, named the way OmniRig's own window names them.
 *
 * Same category as `AMP_FAMILIES`: this is not prose, it is the string an operator reads in
 * ANOTHER program's interface and has to match this picker against. A translated "RIG 1" names
 * nothing in OmniRig, so the label the panel shows is also the label OmniRig shows. Indexed by
 * the stored slot number, which is the `value` beside it.
 */
const OMNIRIG_SLOTS: Record<1 | 2, string> = { 1: 'RIG 1', 2: 'RIG 2' }

/**
 * The quick-reply macro set named for a Q-code.
 *
 * Same category as `OMNIRIG_SLOTS`: QSO is the hobby's own three letters, identical in every
 * language, so it is a token rather than a catalog entry — exactly as the CQ inside the
 * "Band / CQ" label beside it is a token inside a label whose other word is prose. It lives
 * here rather than inline because a bare word in JSX text is what the i18n guard reads as
 * un-migrated English (i18n/hardcoded-strings.test.ts).
 */
const MACRO_SET_QSO = 'QSO'

/** The CW F1 macro's role, which is the Q-code that key sends — same category as
 *  `MACRO_SET_QSO`, and the reason it sits beside it rather than in the catalog. */
const MACRO_SET_CQ = 'CQ'

/**
 * The RTTY Auto-call timing bounds and the values the controls ship carrying (#304).
 *
 * ⚠️ **A SECOND COPY OF A NUMBER THE ENGINE ALSO HOLDS**, and the reason it is exported is that
 * a copy nothing checks is a copy that drifts. `Settings::rtty_seq_config` clamps to exactly
 * these bounds and `SeqConfig::default` is exactly these defaults;
 * `SettingsPanel.rttyauto.test.tsx` reads the Rust source and fails if the two ever disagree.
 * Widening only the input's `max` would otherwise produce a box that accepts a number the
 * sequencer silently refuses — a control that looks like it worked and did nothing.
 */
export const RTTY_AUTO_LISTEN_SECS_MIN = 5
export const RTTY_AUTO_LISTEN_SECS_MAX = 120
export const RTTY_AUTO_LISTEN_SECS_DEFAULT = 30
export const RTTY_AUTO_REPEATS_MIN = 1
export const RTTY_AUTO_REPEATS_MAX = 10
export const RTTY_AUTO_REPEATS_DEFAULT = 3

/**
 * The saved RTTY tone pair's low tone: the range it is used in and the standard it falls back to.
 * A SECOND COPY of `RTTY_LOW_TONE_HZ_MIN/MAX` in `settings.rs` (`Settings::rtty_low_tone`), checked
 * by `SettingsPanel.rttysignal.test.tsx`. 2700 + the widest shift (850) stays inside the passband.
 */
export const RTTY_LOW_TONE_HZ_MIN = 300
export const RTTY_LOW_TONE_HZ_MAX = 2700
export const RTTY_LOW_TONE_HZ_DEFAULT = 2125

/** `v` if it is a low tone the engine uses, else the 2125 standard — what the engine reads. */
export function validLowTone(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= RTTY_LOW_TONE_HZ_MIN && v <= RTTY_LOW_TONE_HZ_MAX
    ? v
    : RTTY_LOW_TONE_HZ_DEFAULT
}

/** A loaded form whose stored low tone is outside the range carries the standard instead, so the
 *  box shows what the engine uses and the next Save writes it (a missing key stays missing). */
function withValidLowTone(s: Settings): Settings {
  return s.rttyLowToneHz === undefined || s.rttyLowToneHz === validLowTone(s.rttyLowToneHz)
    ? s
    : { ...s, rttyLowToneHz: RTTY_LOW_TONE_HZ_DEFAULT }
}

/**
 * APRS's own wire formats, shown as examples or written into a frame.
 *
 * `ssid` is a callsign, `path` is a digipeater path the packet carries verbatim, and `isHost`
 * is a hostname — all three are matched literally by something outside this program, so all
 * three stay here and are interpolated into the prose beside them.
 */
const APRS_EXAMPLES = {
  ssid: 'KD9TAW-9',
  path: 'WIDE1-1, WIDE2-1',
  isHost: 'rotate.aprs2.net',
} as const

/**
 * The FCC rule the SSTV callsign burn-in satisfies. A citation is an address into a legal
 * text — the same in every language, and a decimal comma in it would name a different rule.
 */
const SSTV_ID_RULE = '§97.119(b)(4)'

/** The ISS SSTV downlink, in MHz. A dial reading: formatted invariantly, never written into
 *  a sentence (`i18n/index.ts`, the invariant-token rule). */
const ISS_SSTV_MHZ = 145.8
/** 20 m's SSTV calling frequency and its band, where the SSTV screen tunes on opening from an HF
 *  band with no SSTV channel (#451). Dial readings and band names, interpolated into the hint. */
const SSTV_20M_MHZ = 14.23
const SSTV_20M_BAND = '20m'

/**
 * Tokens the panel prints beside a number or stores as a `<select>` value, where the row has
 * no prose in it at all. Named rather than written inline for the `MACRO_SET_QSO` reason: a
 * bare word in JSX text is what the i18n guard reads as un-migrated English. `RTS` is a serial
 * control line, `USB` a sideband and `Hz` a unit symbol — the same category as `LINK_TOKENS` in
 * the Now-Bar.
 */
const SERIAL_LINE_RTS = 'RTS'
const SIDEBAND_USB = 'USB'
const UNIT_HZ = 'Hz'

/**
 * THE POSITION-NAME RULE, for each save that can turn club sync on: Save, and the click that joins
 * a found club event. True when the save turns club sync on, or takes away a name that was there,
 * and leaves no position name. `saved` is what is saved before it, `next` what it leaves saved. It
 * asks about the CHANGE, never the state; `handleSubmit` says why.
 */
function positionNameMissing(saved: Settings | null, next: Settings): boolean {
  const wasHosting = saved?.fdHostEnable === true
  const hadJoin = (saved?.fdJoinAddr ?? '').trim() !== ''
  const hadName = (saved?.fdPositionName ?? '').trim() !== ''
  const turningClubSyncOn =
    (next.fdHostEnable && !wasHosting) || ((next.fdJoinAddr ?? '').trim() !== '' && !hadJoin)
  const clearingTheName = hadName && (next.fdPositionName ?? '').trim() === ''
  return (turningClubSyncOn || clearingTheName) && (next.fdPositionName ?? '').trim() === ''
}

export function SettingsPanel({
  fieldDay,
  clubLink,
  onSaved,
  onReportProblem,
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
    await withErrorToast(async () => {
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
      setForm(withValidLowTone(fresh))
      setEditingRadioId(fresh.activeRadio)
      dirtyRef.current = false
      savedRef.current = fresh
      setOsnHeardChoice(null)
      onSaved?.()
      pushToast(t('settings.backup.restore.done'), 'success')
      // ⛔ A restore keeps the licence class and the transmit safety as this station has them
      // (`STATION_TX_SAFETY` in the backend), whatever the file says: said every time, so an
      // operator restoring onto a new computer knows to set them here.
      pushToast(t('settings.backup.restore.keptSafety'), 'info')
    }, t('settings.backup.restore.failed'))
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
    const snap = await withErrorToast(
      () => resetSettings(),
      t('settings.backup.reset.failed'),
    )
    if (snap) {
      const fresh = await getSettings()
      setForm(withValidLowTone(fresh))
      setEditingRadioId(fresh.activeRadio)
      dirtyRef.current = false
      savedRef.current = fresh
      setOsnHeardChoice(null)
      onSaved?.()
      pushToast(t('settings.backup.reset.done'), 'success')
    }
  }
  // D#278: browser-local display preference, not a Settings field — no save round-trip.
  const [logbookGlobe, setLogbookGlobe] = useLogbookGlobe()
  const [reopenWindows, setReopenWindows] = useReopenWindows()
  // Browser-local like the globe: whether resting the pointer on a call opens its station card.
  const [callCardHover, setCallCardHover] = useCallCardHover()
  const [qsyWipe, setQsyWipe] = useQsyWipe()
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
  // The operator's own answer on the network's decodes switch in this form, or null before one. It lives as long
  // as the form does: the network's section is drawn only while the App tab shows, and an answer it kept itself
  // was forgotten on leaving the tab while the form's unsaved no lived on, so another switch re-ticked it. And no
  // longer: every place that loads the whole form and its saved copy from disk (first load, Restore, Reset, the
  // active radio changing, Make active, Load profile) clears it, so an answer given to one form never acts on another.
  const [osnHeardChoice, setOsnHeardChoice] = useState<boolean | null>(null)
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
  // The settings each radio keeps for itself (its PTT lines, keyers, devices, split, scope and
  // power caps): with more than one radio, say whose they are. They edit the
  // radio in use, as the Rig & CAT form does; a switch brings the other radio's own.
  const thisRadio = () => {
    const radios = form?.radios ?? []
    if (radios.length < 2) return null
    const name = radios.find((r) => r.id === form?.activeRadio)?.name ?? ''
    return <span className="settings-hint" data-this-radio="">{t('settings.thisRadio.hint', { name })}</span>
  }
  // #165: where sharing really is — the station's answer while it serves, else the setting.
  const sharePort = radio?.catSharePort ?? (form?.catBrokerPort || 4532)
  // #289 — the data + log folder. Read once when Settings opens; a change applies at the next
  // launch, so the readout keeps saying what THIS run is using until then.
  const [dataFolder, setDataFolderInfo] = useState<DataFolderInfo | null>(null)
  const [dataFolderPath, setDataFolderPath] = useState('')
  const [dataFolderNote, setDataFolderNote] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    getDataFolder()
      .then((info) => { if (live) setDataFolderInfo(info) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  const chooseDataFolder = async (copy: boolean) => {
    const target = dataFolderPath.trim()
    if (!target) return
    await withErrorToast(async () => {
      const report = await setDataFolder(target, copy)
      setDataFolderNote(
        copy
          ? t('settings.dataFolder.copied', { files: report.files, bytes: report.bytes })
          : t('settings.dataFolder.chosen'),
      )
      setDataFolderInfo(await getDataFolder())
    }, t('settings.dataFolder.failed'))
  }
  // Browse fills the field in; it does not adopt anything. Typing or pasting a path stays the
  // other way in and is not a fallback — a UNC or a network share an OS picker will not reach
  // is exactly the case the field is there for.
  const browseDataFolder = async () => {
    await withErrorToast(async () => {
      const picked = await pickDataFolder()
      // Cancel is a null, not an error: leave whatever was typed exactly as it was.
      if (picked) setDataFolderPath(picked)
    }, t('settings.dataFolder.browse.failed'))
  }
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
  const narrow = winW < MAIN_HOLD_WIDTH
  const autoCeil = autoFloor(windowFit, true, scaleShrink, winW)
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
  // Read LIVE, not at module load: the catalogs are installed during startup, after this
  // module is imported (see localeChoices).
  const languages = localeChoices()
  const [allTxtPath, setAllTxtPath] = useState('')
  const [diagLogPath, setDiagLogPath] = useState('')
  const [recordingsPath, setRecordingsPath] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'saving' | 'saved'>('loading')
  const [error, setError] = useState<string | null>(null)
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
  // AD1C's `=VER` dates are `yyyymmdd`; show them as ISO dates.
  const ctyVerDate = (v: string) =>
    v.length === 8 ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6)}` : v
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
  const runQrzTest = () => {
    setQrzTest({ state: 'testing', msg: t('settings.connections.test.testing') })
    qrzTestConnection()
      .then((msg) => setQrzTest({ state: 'ok', msg }))
      .catch((e) => setQrzTest({ state: 'fail', msg: String(e) }))
  }
  // LoTW / eQSL / ClubLog Tests: each signs in and READS (never uploads), keyed by the
  // Connections row id. Same idle | testing | result shape as the QRZ Test above.
  const [svcTest, setSvcTest] = useState<
    Record<string, { state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>
  >({})
  const runSvcTest = (id: string) => {
    const test = SERVICE_TESTS[id]
    if (!test) return
    setSvcTest((p) => ({ ...p, [id]: { state: 'testing', msg: t('settings.connections.test.testing') } }))
    test()
      .then((msg) => setSvcTest((p) => ({ ...p, [id]: { state: 'ok', msg } })))
      .catch((e) => setSvcTest((p) => ({ ...p, [id]: { state: 'fail', msg: String(e) } })))
  }
  const [n3fjpTest, setN3fjpTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>({ state: 'idle', msg: '' })
  const runN3fjpTest = () => {
    setN3fjpTest({ state: 'testing', msg: t('settings.connections.test.testing') })
    // The host and port as the form shows them, saved or not: the Test saves nothing.
    n3fjpTestConnection((form?.n3fjpHost ?? '').trim(), form?.n3fjpPort ?? 1100)
      .then((msg) => setN3fjpTest({ state: 'ok', msg }))
      .catch((e) => setN3fjpTest({ state: 'fail', msg: n3fjpTestFailure(String(e)) }))
  }
  useEffect(() => {
    if (status !== 'saved') return
    const id = window.setTimeout(() => setStatus('idle'), 2500)
    return () => window.clearTimeout(id)
  }, [status])
  const [connLog, setConnLog] = useState<ConnEvent[]>([])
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
        .then((l) => live && setConnLog(l))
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
      getCredentialsStatus().then((c) => live && setCreds(c)).catch(() => {})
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
  // One confirmation download at a time, as on the Logbook: while LoTW's runs, eQSL's waits, and
  // the other way round.
  const downloading = lotwSyncing || eqslSyncing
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
        setForm((prev) => (prev ? { ...prev, ...keys } : prev))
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
  const cloudlogChosen =
    form !== null &&
    cloudlogPicked !== null &&
    cloudlogPicked.stationId === (form.cloudlogStationId ?? '').trim()
      ? cloudlogPicked
      : null
  const cloudlogMismatch =
    form !== null && cloudlogChosen !== null
      ? cloudlogLocationMismatch(cloudlogChosen, form.mycall, form.mygrid)
      : null
  const findCloudlogStations = async () => {
    setCloudlogStationsBusy(true)
    setCloudlogStationsError(null)
    try {
      const list = await getCloudlogStations()
      setCloudlogStations(list)
      const chosen = (form?.cloudlogStationId ?? '').trim()
      setCloudlogPicked(list.find((st) => st.stationId === chosen) ?? null)
    } catch (e) {
      // The backend's sentence is Nexus's own or a redacted category — never the URL, which
      // carries the key (see cloudlog_station_info).
      setCloudlogStations(null)
      setCloudlogStationsError(e instanceof Error ? e.message : String(e))
    } finally {
      setCloudlogStationsBusy(false)
    }
  }
  // Where a deep link asked us to land. Resolved once per REQUEST (`targetSeq`), not merely per
  // `target` string, so a caller can pass prose ("Settings ▸ Radio ▸ Audio") or a bare section
  // id and get the same result, and a repeat of the same target still lands; an unresolvable
  // target leaves the default landing rather than doing nothing.
  const resolvedTarget = useMemo(() => (target ? resolveTarget(target) : null), [target, targetSeq])
  const [tab, setTab] = useState<SettingsTab>(resolvedTarget?.tab ?? 'station')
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
  const pressClubFirewall = (action: 'allow' | 'remove') => {
    setClubFwBusy(true)
    setClubFwNote(null)
    clubFirewallPress(action)
      .then((outcome) => {
        setClubFw(outcome.status)
        setClubFwNote(clubFirewallPressLine(action, outcome))
      })
      .catch((e) => setClubFwNote(clubFirewallRefusalLine(String(e))))
      .finally(() => setClubFwBusy(false))
  }
  // Same shape for the Connect LAN page's status row: only while its own tab is open
  // and the toggle is on, so a closed panel polls nothing.
  const [connectWeb, setConnectWeb] = useState<ConnectWebStatus | null>(null)
  useEffect(() => {
    if (tab !== 'appearance' || !form?.connectWeb) {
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
    setOpenTarget(resolvedTarget.group ?? resolvedTarget.section ?? null)
  }, [resolvedTarget])
  // The cards' one scroller, which the section list reads and follows, and the tall-card measure below.
  const scrollRef = useRef<HTMLDivElement>(null)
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
  const statusOn = viewportAtLeast(vc, 'lg') && (tab === 'radio' || tab === 'services')
  const [statusEl, setStatusEl] = useState<HTMLElement | null>(null)
  // A card taller than about 0.6 of the scroller may continue in the next column, between its fields
  // (styles.css `data-tall`): kept to one column it would make the tab scroll further than one section
  // per row did. Measured when the tab, the form or the window class changes, and when the scroller
  // changes size; a card's own height is the sum of its fragments, so marking it does not change it.
  useLayoutEffect(() => markTallCards(scrollRef.current), [tab, form, vc])
  useEffect(() => {
    const sc = scrollRef.current
    if (!sc || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => markTallCards(sc))
    ro.observe(sc)
    return () => ro.disconnect()
  }, [])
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
  }, [tab, form])
  // Scroll AFTER the tab's JSX has mounted — only the active tab renders, so the anchor does not
  // exist until the tab switch has painted. Two frames: one for the tab body, one for a
  // disclosure that `SettingsGroup` opens in its own effect. Every request scrolls, a repeat of
  // the section already open included (`resolvedTarget` is new per request).
  useEffect(() => {
    if (!openTarget) return
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        const el = document.getElementById(`settings-${openTarget}`)
        // `block: 'start'` (not the usual 'nearest'): a deep link means "show me this section",
        // so it belongs at the top of the scroller, not merely on screen.
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      })
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [openTarget, tab, resolvedTarget])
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
    void getSettings()
      .then((s) => {
        setForm(withValidLowTone(s))
        dirtyRef.current = false
      savedRef.current = s
        setOsnHeardChoice(null)
        setEditingRadioId(activeRadioId) // form now mirrors the (new) active radio
      })
      .catch(() => {})
  }, [activeRadioId])

  useEffect(() => {
    let mounted = true
    setStatus('loading')
    getSettings()
      .then((s) => {
        if (mounted) {
          setForm(withValidLowTone(s))
          dirtyRef.current = false
      savedRef.current = s
          setOsnHeardChoice(null)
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

  // Per-mode RF-power ceiling: shown as a PERCENT (0–100), stored as a 0–1 fraction; empty = no
  // cap (null). Clamped 0–100 so a fat-finger can't store a >100% "cap"; junk input is ignored.
  const updatePowerCap = (key: 'maxPowerPhone' | 'maxPowerCw' | 'maxPowerDigital', pct: string) => {
    markDirty()
    const t = pct.trim()
    const frac = t === '' ? null : Math.min(100, Math.max(0, Number(t))) / 100
    setForm((prev) =>
      prev
        ? { ...prev, [key]: t !== '' && !Number.isFinite(frac as number) ? prev[key] : frac }
        : prev,
    )
  }
  const capPct = (v: number | null | undefined): string => (v == null ? '' : String(Math.round(v * 100)))

  // The high-SWR cutoff's threshold. NOT nullable — blank means "the operator is mid-edit",
  // not "no cutoff", and the switch beside it is what turns the feature off. So a blank or a
  // junk entry KEEPS the previous value rather than storing 0, which would be a cutoff that
  // fires on the first reading of every transmission. (Rust clamps again on read; this is the
  // near guard, not the only one.)
  const updateSwrThreshold = (raw: string) => {
    markDirty()
    const n = Number(raw.trim())
    if (raw.trim() === '' || !Number.isFinite(n)) return
    setForm((prev) => (prev ? { ...prev, swrStopThreshold: Math.min(99, Math.max(1, n)) } : prev))
  }

  // SSTV drive, stored as a PERCENT (unlike the caps above, which are 0–1 fractions) because
  // the control it seeds is a percent slider. Blank = null = never touch the rig's power, which
  // is the shipped behaviour — `updateNum` cannot express that state, it would store 0.
  const updateSstvTxPower = (pct: string) => {
    markDirty()
    const t = pct.trim()
    const n = t === '' ? null : Math.min(100, Math.max(0, Math.round(Number(t))))
    setForm((prev) =>
      prev
        ? { ...prev, sstvTxPowerPct: t !== '' && !Number.isFinite(n as number) ? prev.sstvTxPowerPct : n }
        : prev,
    )
  }

  // True while the form edits a radio that is NOT the one in use. Its RX Gain and Drive then edit
  // the form only, and Save stores them on that radio: `set_rx_gain` / `set_tx_level` take no radio,
  // so applying them live would change the radio in use. Keyed on the LIVE active radio, as the
  // satellite VFO map's guard is, because that is the radio the two verbs act on.
  const editingOtherRadio = editingRadioId != null && editingRadioId !== (activeRadioId ?? form?.activeRadio)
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
  const applyTxLevelLive = (value: number, force = false) => {
    if (editingOtherRadio) return
    const now = Date.now()
    if (!force && now - txLevelThrottleRef.current < 60) return
    txLevelThrottleRef.current = now
    void setTxLevel(value).catch(() => pushToast(t('settings.audio.txPower.failed'), 'error'))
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
      return { ...prev, [key]: raw }
    })
  }

  const updateBool = (key: FieldKey, value: boolean) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  // #637: one sound's tone. The standard tone is the absence of an entry, so the stored map holds
  // only what the operator chose; an entry this build does not know (a later build's sound) is kept.
  const updateSoundTone = (sound: SoundId, tone: SoundTone) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const soundTones = { ...(prev.soundTones ?? {}) }
      if (tone === 'standard') delete soundTones[sound]
      else soundTones[sound] = tone
      return { ...prev, soundTones }
    })
  }

  // Declare or end an unassisted entry: at once, by its own command rather than Save, with the form
  // field synced so a later Save cannot write the stale value back. The Unassisted entry switch and
  // the offer beside a NON-ASSISTED declaration both come here, and only on the operator's click.
  const declareUnassisted = (on: boolean) => {
    updateBool('unassistedMode', on)
    setUnassistedMode(on)
      .then(() => getAssistanceJournal().then(setAssistLog))
      .catch(() => {})
  }

  // The GEOGRAPHIC alert scope (#174). Both halves are plain add/remove on a list, and both
  // default EMPTY — which is "alert on everywhere", the behaviour before this setting existed.
  // There is deliberately no master toggle: the lists ARE the state, so there is no hidden
  // "armed with nothing selected" flag.
  const toggleAlertContinent = (code: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const cur = prev.alertContinents ?? []
      // Stored in CONTINENT_CODES order, so the saved value is stable however it was ticked.
      const next = new Set(cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code])
      return { ...prev, alertContinents: CONTINENT_CODES.filter((c) => next.has(c)) }
    })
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

  const toggleAlertEntity = (entity: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const cur = prev.alertEntities ?? []
      const next = cur.includes(entity) ? cur.filter((e) => e !== entity) : [...cur, entity].sort()
      return { ...prev, alertEntities: next }
    })
  }

  // The DX-cluster node list (SSB/phone aggregator). Functional update so rapid edits
  // (add/remove/edit a row) never race on a stale `form` capture.
  const mutateClusterHosts = (fn: (hosts: string[]) => string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, clusterHosts: fn(prev.clusterHosts ?? []) } : prev))
  }

  // The APRS-IS budlist. Edited as one comma-separated field rather than a row editor: it is a
  // short list of callsigns, and typing them is faster than adding rows one at a time.
  const setWatchCalls = (calls: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, aprsIsWatchCalls: calls } : prev))
  }

  // JS8 @GROUP memberships, edited as one comma-separated field like the APRS-IS budlist
  // above. Normalised on the way in — upper-case, one leading '@' — so the operator may type
  // either form; js8::proto::callsign::GROUPS (the wire) is the authority on which names exist,
  // and the engine's compose refuses an unknown one with a reason.
  const setJs8Groups = (groups: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, js8Groups: groups } : prev))
  }
  // JS8Call's allow/deny lists, one comma-separated field each, upper-cased as JS8Call's
  // `splitWords` reads them (Configuration.cpp:2416-2428).
  const setJs8CallList = (
    key: 'js8AutoreplyAllow' | 'js8AutoreplyDeny' | 'js8HbAckDeny' | 'js8SpotNever',
    raw: string,
  ) => {
    markDirty()
    const calls = raw
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
    setForm((prev) => (prev ? { ...prev, [key]: calls } : prev))
  }
  // The JS8 lists, marks and sounds (Js8ListsSettings): each list as it parses, each mark as typed.
  const setJs8Words = (key: 'js8RxBlocklist' | 'js8HighlightPrimary' | 'js8HighlightSecondary', list: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: list } : prev))
  }
  const setJs8Mark = (key: 'js8Eot' | 'js8Mfi', value: string) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
  }
  const setJs8Sounds = (events: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, js8Sounds: events } : prev))
  }
  // A JS8 sound's WAV file (Js8ListsSettings): null goes back to the built-in tone.
  const setJs8SoundFile = (event: string, path: string | null) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const files = { ...(prev.js8SoundFiles ?? {}) }
      if (path) files[event] = path
      else delete files[event]
      return { ...prev, js8SoundFiles: files }
    })
  }
  const parseJs8Groups = (raw: string): string[] =>
    raw
      .split(',')
      .map((g) => g.trim().toUpperCase().replace(/^@+/, ''))
      .filter(Boolean)
      .map((g) => `@${g}`)
  // Whole non-negative minutes, up to `max`; junk leaves the stored value alone (never coerces
  // to 0).
  const updateMinutes = (
    key:
      | 'js8HbIntervalMin'
      | 'js8CqIntervalMin'
      | 'js8IdleWatchdogMin'
      | 'js8CallsignAgingMin'
      | 'js8ActivityAgingMin',
    raw: string,
    max = Infinity,
  ) => {
    const n = Number(raw)
    if (raw.trim() === '' || Number.isNaN(n)) return
    updateNum(key, Math.min(max, Math.max(0, Math.floor(n))))
  }

  // The RF digipeater path, edited as one comma-separated field for the same reason as the
  // budlist above. An EMPTY list is a real value here — "direct, no digipeaters" — so this
  // must never coerce empty to a default.
  const setAprsPath = (hops: string[]) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, aprsPath: hops } : prev))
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

  // Macros are edited as comma-separated text per context; commit on change.
  // CW F-key macro editor. Empty/unset = the cockpit's built-in defaults; "Customize"
  // seeds the editor from them so the operator tweaks rather than starts blank.
  // The Guided copilot recommends the next F-key by ROLE (CQ → answer → report → 73):
  // customization changes the TEXT each key sends, never the key's job — so the
  // recommended-key highlight and the auto call fill (!) keep working for everyone.
  // The ROLE table moved to the catalog with the CW tab's editor, as the comment
  // that stood here said it would. A role says what the key is FOR, which is prose — except
  // F1's, which is the Q-code the key sends and stays a token beside `MACRO_SET_QSO`.
  //
  // ⚠️ `CW_MACRO_DEFAULTS` DID NOT MOVE AND MUST NOT. It is SEED DATA: the moment "Customize"
  // is pressed these labels are written into `settings.json` as the operator's own macro set,
  // so a translated label is a translated PERSISTED value, stale the day the locale changes.
  // Its `text` is macro tokens ({MYCALL}, {RST}) and was never translatable in any language.
  const CW_MACRO_ROLES: Record<string, string> = {
    F1: MACRO_SET_CQ,
    F2: t('settings.cw.macros.role.answer'),
    F3: t('settings.cw.macros.role.report'),
    F4: t('settings.cw.macros.role.signOff'),
    F5: t('settings.cw.macros.role.myCall'),
    F6: t('settings.cw.macros.role.hisCall'),
    F7: t('settings.cw.macros.role.askRepeat'),
    F8: t('settings.cw.macros.role.query'),
  }
  const CW_MACRO_DEFAULTS: { key: string; label: string; text: string }[] = [
    { key: 'F1', label: 'CQ', text: 'CQ CQ DE {MYCALL} {MYCALL} K' },
    { key: 'F2', label: 'Call', text: '! DE {MYCALL} {MYCALL} K' },
    { key: 'F3', label: 'Reply', text: '! DE {MYCALL} UR {RST} {RST} NAME {NAME} {NAME} HW? KN' },
    { key: 'F4', label: '73', text: '! DE {MYCALL} TU 73 SK' },
    { key: 'F5', label: 'My Call', text: '{MYCALL}' },
    { key: 'F6', label: 'His Call', text: '! ' },
    { key: 'F7', label: 'AGN', text: 'AGN AGN' },
    { key: 'F8', label: '?', text: '? ' },
  ]
  // --- CW macro profiles (named F-key sets; the active one drives the cockpit) ---
  // The backend migrates the legacy flat `cw` list into a "Default" profile on load, so
  // `cwProfiles` always has at least one entry. The macro grid below edits the ACTIVE
  // profile's macros; an empty macro list means the cockpit's built-in F1–F8 defaults.
  const cwProfiles = form?.macros.cwProfiles ?? []
  const activeCwIdx = form?.macros.activeCwProfile ?? 0
  const activeCwMacros = cwProfiles[activeCwIdx]?.macros ?? []

  const selectCwProfile = (i: number) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, macros: { ...prev.macros, activeCwProfile: i } } : prev))
  }
  const addCwProfile = () => {
    // The suggested name is a DISPLAY label, not seed data in the `CW_MACRO_DEFAULTS` sense:
    // profiles are keyed by index everywhere, nothing reads the name back, and the same entry
    // is what the picker falls back to for a profile with no name at all.
    const name = window
      .prompt(
        t('settings.cw.macros.profiles.addPrompt'),
        t('settings.cw.macros.profiles.unnamed', { n: cwProfiles.length + 1 }),
      )
      ?.trim()
    if (!name) return
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const list = prev.macros.cwProfiles ?? []
      const cur = list[prev.macros.activeCwProfile ?? 0]?.macros ?? []
      // Seed from the current profile's macros (a copy) so a new set starts editable, or
      // the built-in defaults when the current profile is still on the built-ins (empty).
      const seed = cur.length ? cur.map((m) => ({ ...m })) : CW_MACRO_DEFAULTS.map((m) => ({ ...m }))
      const next = [...list, { name, macros: seed }]
      return { ...prev, macros: { ...prev.macros, cwProfiles: next, activeCwProfile: next.length - 1 } }
    })
  }
  const renameCwProfile = () => {
    const cur = cwProfiles[activeCwIdx]
    if (!cur) return
    const name = window.prompt(t('settings.cw.macros.profiles.renamePrompt'), cur.name)?.trim()
    if (!name) return
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, i) => (i === idx ? { ...p, name } : p))
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }
  const deleteCwProfile = () => {
    if (cwProfiles.length <= 1) return // never delete the last profile
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).filter((_, i) => i !== idx)
      return {
        ...prev,
        macros: { ...prev.macros, cwProfiles: list, activeCwProfile: Math.min(idx, list.length - 1) },
      }
    })
  }
  // Seed / clear the ACTIVE profile's macros (empty list = the built-in defaults). Its ESM step
  // mapping goes with the keys it named: a profile on the built-in sets has no control for one
  // (Settings ▸ Contesting), so a mapping kept through Reset could be neither seen nor cleared.
  const setCwMacros = (macros: { key: string; label: string; text: string }[]) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, i) => {
        if (i !== idx) return p
        const { esmRoles: _was, ...rest } = p
        return { ...rest, macros }
      })
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }
  // By KEY, not by row: the grid shows the keys the dock shows (`cwVisibleMacros`), so a row past
  // F8 may be one the profile does not hold yet, and is added to it on the first character.
  const updateCwMacro = (key: string, field: 'label' | 'text', value: string) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, pi) => {
        if (pi !== idx) return p
        const macros = p.macros.some((m) => m.key === key)
          ? p.macros.map((m) => (m.key === key ? { ...m, [field]: value } : m))
          : [...p.macros, { key, label: '', text: '', [field]: value }]
        return { ...p, macros }
      })
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }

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
      <label className="settings-field">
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
        <span className="settings-hint">{t('settings.macroCount.hint')}</span>
      </label>
    )

  // --- Enter Sends Message: each set's own mapping of its keys to ESM's steps ---
  // A mapping describes its set, so it is saved WITH the set: on the active CW profile, per
  // RTTY set id, and one for the voice keyer. Nothing mapped = no key at all, so a set nobody
  // mapped saves exactly as it did before ESM existed. The RTTY cockpit's own save
  // (`setRttyMacros`) writes its sets and leaves this mapping alone; a Save here writes it.
  const [esmRttySet, setEsmRttySet] = useState<MacroSetId>('contest')
  const setCwEsmRoles = (esmRoles: EsmRoleMap | undefined) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const idx = prev.macros.activeCwProfile ?? 0
      const list = (prev.macros.cwProfiles ?? []).map((p, i) => {
        if (i !== idx) return p
        const { esmRoles: _was, ...rest } = p
        return esmRoles ? { ...rest, esmRoles } : rest
      })
      return { ...prev, macros: { ...prev.macros, cwProfiles: list } }
    })
  }
  const setRttyEsmRoles = (set: MacroSetId, esmRoles: EsmRoleMap | undefined) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const { rttyEsmRoles, ...macros } = prev.macros
      const { [set]: _was, ...others } = rttyEsmRoles ?? {}
      const sets = esmRoles ? { ...others, [set]: esmRoles } : others
      return { ...prev, macros: Object.keys(sets).length ? { ...macros, rttyEsmRoles: sets } : macros }
    })
  }
  const setVoiceEsmRoles = (esmRoles: EsmRoleMap | undefined) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const { voiceEsmRoles: _was, ...rest } = prev
      return esmRoles ? { ...rest, voiceEsmRoles: esmRoles } : (rest as Settings)
    })
  }

  const updateMacros = (ctx: keyof Settings['macros'], raw: string) => {
    markDirty()
    const list = raw
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x.length > 0)
    setForm((prev) =>
      prev ? { ...prev, macros: { ...prev.macros, [ctx]: list } } : prev,
    )
  }

  /** WSJT-X Split Operation (none | rig | fakeit). */
  const setSplitMode = (m: NonNullable<Settings['splitMode']>) => {
    markDirty()
    setForm((prev) => (prev ? { ...prev, splitMode: m } : prev))
  }

  /** Choosing a VFO mapping IS confirming it — for the OPERATING (active)
   * radio, resolved by the BACKEND at write time: the pick invokes the
   * `confirmSatUplink` verb with no radio id, so a form snapshot that went
   * stale while the panel sat open (the active radio can change elsewhere)
   * can never record consent for the wrong rig. Write-through, not
   * form-buffered — the consent pair is engine-owned live state that the
   * Save payload cannot carry, which is what keeps a stale snapshot from
   * resurrecting a pruned consent. The select still disables itself in the
   * per-radio Edit flow: a live pick there would confirm the operating
   * radio while the panel shows another rig's card. A second radio is
   * confirmed on the pass rail. */
  const setSatVfoMap = (m: NonNullable<Settings['satVfoMap']>) => {
    // Mirror into the form for display only — the backend owns the value.
    setForm((prev) => (prev ? { ...prev, satVfoMap: m } : prev))
    void confirmSatUplink(m).catch(() =>
      pushToast(t('settings.satellites.vfoMap.failed'), 'error'),
    )
  }

  // --- working-frequency overrides (Frequencies tab) ---
  const updateOverride = (idx: number, patch: Partial<WorkingFrequency>) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const list = [...(prev.workingFrequencies ?? [])]
      if (!list[idx]) return prev
      list[idx] = { ...list[idx], ...patch }
      return { ...prev, workingFrequencies: list }
    })
  }

  const addOverride = () => {
    markDirty()
    setForm((prev) =>
      prev
        ? {
            ...prev,
            workingFrequencies: [
              ...(prev.workingFrequencies ?? []),
              { band: '20m', mode: 'FT8', mhz: 14.074 },
            ],
          }
        : prev,
    )
  }

  const removeOverride = (idx: number) => {
    markDirty()
    setMhzDraft(null)
    setForm((prev) =>
      prev
        ? { ...prev, workingFrequencies: (prev.workingFrequencies ?? []).filter((_, i) => i !== idx) }
        : prev,
    )
  }

  const resetOverrides = async () => {
    if (
      (form?.workingFrequencies?.length ?? 0) > 0 &&
      !(await confirmDialog({
        title: t('settings.workingFreq.reset.confirm.title'),
        body: t('settings.workingFreq.reset.confirm.body'),
        confirmLabel: t('settings.workingFreq.reset.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    markDirty()
    setMhzDraft(null)
    setForm((prev) => (prev ? { ...prev, workingFrequencies: [] } : prev))
  }

  /** Commit a typed MHz only when valid (positive, finite); otherwise keep prior. */
  const commitMhz = (idx: number, raw: string) => {
    const num = Number(raw)
    if (raw.trim() !== '' && Number.isFinite(num) && num > 0) updateOverride(idx, { mhz: num })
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

  // The rotator twin, and it exists because the rotator picker did NOT have one: picking a
  // model wrote `rotatorModel` and nothing else, so a SPID or a Green Heron kept the app-wide
  // 9600 that its backend does not run at. Same rule, same shape — see `ROT_FIXED_BAUD`.
  const selectRotator = (modelNum: number) => {
    markDirty()
    setForm((prev) => {
      if (!prev) return prev
      const baud = baudForRotator(modelNum, prev.rotatorBaud ?? 9600)
      return { ...prev, rotatorModel: modelNum, ...(baud ? { rotatorBaud: baud } : {}) }
    })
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
    const fields = radioPatch(r)
    setForm((prev) => (prev ? { ...prev, ...fields } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...fields }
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
      const now = radioPatch(stored) as unknown as Record<string, unknown>
      const base = was as unknown as Record<string, unknown>
      setForm((prev) => {
        if (!prev) return prev
        const shown = prev as unknown as Record<string, unknown>
        const fresh: Record<string, unknown> = {}
        for (const key of RADIO_FIELDS) {
          if (JSON.stringify(shown[key]) === JSON.stringify(base[key])) fresh[key] = now[key]
        }
        savedRef.current = { ...was, ...fresh }
        return { ...prev, ...fresh }
      })
    })
  }
  const reloadRadios = () => {
    void getSettings().then((s) => {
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
  const handleAddRadio = async () => {
    // Selecting the new radio for editing (below) replaces what the rig form holds, so unsaved
    // edits get the same confirm as Edit gives them.
    if (
      dirtyRef.current &&
      !(await confirmDialog({
        title: t('settings.radios.edit.confirm.title'),
        body: t('settings.radios.edit.confirm.body'),
        confirmLabel: t('settings.radios.edit.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    // Adding does not switch the station onto the new radio -- see Engine::add_radio. Select it
    // for EDITING instead, so the operator lands on the profile they just made and can configure
    // it, while the rig they are actually operating keeps running.
    void withErrorToast(() => addRadio(), t('settings.radios.add.failed')).then(async (s) => {
      if (!s) return
      reloadRadios()
      const fresh = await getSettings()
      const added = fresh.radios?.[fresh.radios.length - 1]
      if (!added) return
      // …with ITS config in the form, as Edit loads one. Selected without it, the form still held
      // the radio it was editing before, and the first Save copied that radio's port, baud and
      // sound card onto the new one (two Yaesus on a Mac, 2026-10-14).
      showRadio(added)
      setEditingRadioId(added.id)
      dirtyRef.current = false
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
    void withErrorToast(() => removeRadio(id), t('settings.radios.remove.failed')).then(async (s) => {
      if (!s) return
      // …and its fields with it. Handed to the operating radio still holding the deleted radio's
      // port, baud and sound card, the form's next Save folded them into the operating radio.
      if (editingRadioId === id) {
        const fresh = await getSettings()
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
    const radio = form?.radios?.find((r) => r.id === id)
    if (!radio) return
    const bands = radio.bands.includes(band)
      ? radio.bands.filter((b) => b !== band)
      : [...radio.bands, band]
    void withErrorToast(() => setRadioBands(id, bands), t('settings.radios.bands.failed')).then(
      (s) => s && reloadRadios(),
    )
  }
  // --- Band+mode routing rules. Live verbs like the roster above: each edit persists immediately
  // and re-pulls, so the rules survive a later stale-form Save (and an edit made while the rig form
  // is pointed at a non-active radio, where Save goes through update_radio_profile and drops the
  // form entirely).
  const mutateRules = (next: RoutingRule[]) => {
    void withErrorToast(() => setRoutingRules(next), t('settings.routing.rules.failed')).then(
      (s) => s && reloadRadios(),
    )
  }
  // --- App updates: the beta-channel opt-in. A LIVE verb like the roster and routing rules
  // above, and for the sharpest version of the same reason. `set_settings` payloads no longer
  // carry this field at all (the backend keeps the live value), because a payload is a snapshot
  // from whenever its sender last read the settings and some senders hold theirs for the life of
  // the window. Reverting this one is invisible — no error, no toast, no log line; the betas
  // just stop arriving — so it gets the writer that a stale form cannot reach. Optimistic, then
  // reconciled from the backend, so the switch does not lag a round-trip; `savedRef` moves with
  // it because this is already persisted and must not read as an unsaved edit.
  // The Logbook's column choice back to the default table, through its one writer. The Logbook
  // makes the choice; this is the way back to the defaults from where settings are looked for.
  const resetLogbookColumns = () => {
    forgetLegacyMoreColumns()
    setForm((prev) => (prev ? { ...prev, logbookColumns: null } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, logbookColumns: null }
    void withErrorToast(() => setLogbookColumns(null), t('logbook.columns.saveFailed')).then(() => onSaved?.())
  }
  const toggleBetaUpdates = (on: boolean) => {
    setForm((prev) => (prev ? { ...prev, betaUpdates: on } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, betaUpdates: on }
    void withErrorToast(() => setBetaUpdates(on), t('settings.betaUpdates.failed')).then((s) => {
      if (!s) {
        // The write failed and the toast said so — put the switch back where it was, rather
        // than leave it showing a channel the backend is not on.
        setForm((prev) => (prev ? { ...prev, betaUpdates: !on } : prev))
        if (savedRef.current) savedRef.current = { ...savedRef.current, betaUpdates: !on }
        return
      }
      // Re-pulls settings into App, which is what `useSelfUpdate` reads — so the channel
      // takes effect on the next check rather than at the next launch.
      onSaved?.()
    })
  }
  // --- Start at sign-in. The same ONE-WRITER shape as the beta channel above, with one
  // difference: the switch moves only after the backend answers, because the backend changes
  // the operating system's login entry FIRST and persists the choice only if that worked. An
  // optimistic flip would show "on" on a computer that refused, which is exactly the lie the
  // unsupported-platform message exists to prevent.
  const [launchAtLoginError, setLaunchAtLoginError] = useState<string | null>(null)
  // A computer driving a station has a "This computer" section, for its headset.
  const driving = useDriving()
  const toggleLaunchAtLogin = (on: boolean) => {
    setLaunchAtLoginError(null)
    void setLaunchAtLogin(on).then(
      () => {
        setForm((prev) => (prev ? { ...prev, launchAtLogin: on } : prev))
        if (savedRef.current) savedRef.current = { ...savedRef.current, launchAtLogin: on }
        onSaved?.()
      },
      () => setLaunchAtLoginError(t('settings.launchAtLogin.unsupported')),
    )
  }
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
  const joinFoundEvent = async (host: string) => {
    setFdJoinNote(null)
    try {
      const live = await getSettings()
      if (positionNameMissing(live, { ...live, fdJoinAddr: host })) {
        setFdJoinNote(t('settings.save.fdPositionName'))
        setPosNameInvalid(true)
        return
      }
      await patchSettings(() => ({ fdJoinAddr: host }))
      // Saved, so it is not an edit of this form's: a later Save leaves it to whoever holds it then.
      setForm((prev) => (prev ? { ...prev, fdJoinAddr: host } : prev))
      if (savedRef.current) savedRef.current = { ...savedRef.current, fdJoinAddr: host }
      revealJoinLine.current = true
      setFdJoinsSaved((n) => n + 1)
      onSaved?.()
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
      setFdJoinNote(msg || t('settings.save.failed'))
    }
  }
  const handleAddRule = () => {
    const first = form?.radios?.[0]?.id ?? 0
    mutateRules([...(form?.routingRules ?? []), { bands: [], mode: null, radio: first }])
  }
  const handleRemoveRule = (i: number) => {
    mutateRules((form?.routingRules ?? []).filter((_, n) => n !== i))
  }
  const handlePatchRule = (i: number, patch: Partial<RoutingRule>) => {
    mutateRules((form?.routingRules ?? []).map((r, n) => (n === i ? { ...r, ...patch } : r)))
  }
  const handleToggleRuleBand = (i: number, band: string) => {
    const rule = form?.routingRules?.[i]
    if (!rule) return
    handlePatchRule(i, {
      bands: rule.bands.includes(band)
        ? rule.bands.filter((b) => b !== band)
        : [...rule.bands, band],
    })
  }
  // Order IS the precedence (first match wins), so the operator needs to reorder rules.
  const handleMoveRule = (i: number, delta: number) => {
    const rules = [...(form?.routingRules ?? [])]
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
    const fresh = await getSettings().catch(() => null)
    if (!fresh) return false
    const station: Partial<Settings> = {
      mycall: fresh.mycall,
      mygrid: fresh.mygrid,
      opState: fresh.opState,
      stationPowerW: fresh.stationPowerW,
      stationProfiles: fresh.stationProfiles,
      activeStationProfile: fresh.activeStationProfile,
    }
    setForm((prev) => (prev ? { ...prev, ...station } : prev))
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
    if (
      dirtyRef.current &&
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
    showRadio(r)
    setEditingRadioId(id)
    dirtyRef.current = false
  }

  // MAKE ACTIVE — the operating radio swap (carrier dropped first). Separate from Edit now, so
  // configuring a second rig no longer forces you to start operating on it.
  const handleMakeActive = async (id: number) => {
    if (
      dirtyRef.current &&
      !(await confirmDialog({
        title: t('settings.radios.makeActive.confirm.title'),
        body: t('settings.radios.makeActive.confirm.body'),
        confirmLabel: t('settings.radios.makeActive.confirm.action'),
        danger: true,
      }))
    ) {
      return
    }
    void withErrorToast(() => setActiveRadio(id), t('settings.radios.switch.failed')).then((s) => {
      if (!s) return
      void getSettings().then((full) => {
        setForm(full)
        dirtyRef.current = false
      savedRef.current = full
        setOsnHeardChoice(null)
        setEditingRadioId(id)
      })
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

  // One-click apply a detected rig: fill model (if identified) + port + paired audio.
  const applyDetectedRig = (r: DetectedRig) => {
    if (!form) return
    markDirty()
    const baud = r.suggestedModel != null ? baudForRig(r.suggestedModel, form.baud) : null
    const applied = {
      ...form,
      ...(r.suggestedModel != null
        ? { rigModel: r.suggestedModel, rigModelName: r.suggestedModelName ?? '' }
        : {}),
      serialPort: r.portName,
      // Pair RX from the capture list, TX from the OUTPUT list — the rig's CODEC enumerates under
      // different names per direction on Windows, so reusing the input name for audioOut sent TX
      // audio to the PC speakers. Fall back to the input name only if no output paired.
      ...(r.suggestedAudio ? { audioIn: r.suggestedAudio } : {}),
      ...(r.suggestedAudioOut || r.suggestedAudio
        ? { audioOut: r.suggestedAudioOut ?? r.suggestedAudio ?? '' }
        : {}),
      ...(baud ? { baud } : {}),
      // A recognised interface cable keys a serial line, so pre-fill that much. The PTT PORT is
      // only filled when we actually know the answer: `interfaceSharesCatPort === true` means
      // one cable, so blank is correct. `null` means it varies by model — leave whatever the
      // operator already had rather than guessing, because a wrong keying port keys the wrong
      // radio, which is a TX-path error, not a cosmetic one.
      ...(r.interfacePttMethod ? { pttMethod: r.interfacePttMethod } : {}),
      ...(r.interfaceSharesCatPort === true ? { pttSerialPort: '' } : {}),
    }
    setForm(applied)
    if (r.interfaceName) {
      // Do NOT chain into Auto-test the way an unidentified rig does. We know exactly what this
      // device is — a cable — and the sweep would be looking for a radio that this port may not
      // even have a CAT link to yet. Tell the operator the one thing still missing.
      pushToast(
        t('settings.detect.applied.interface', {
          device: r.interfaceName,
          port: r.portName,
        }),
        'success',
      )
    } else if (r.suggestedModel == null) {
      // Unidentified rig (bridge chip only, no model) — instead of making the operator pick a model
      // and Test CAT by hand, chain straight into the port Auto-test, which sweeps COMMON_CAT_MODELS
      // + bauds to find the one that actually answers. Pass the freshly-applied form (state is async).
      pushToast(
        t('settings.detect.applied.identifying', {
          device: r.product || t('settings.detect.unknownRadio'),
          port: r.portName,
        }),
        'info',
      )
      void handleAutoTestPorts(applied)
    } else {
      pushToast(
        t('settings.detect.applied.review', {
          device: r.suggestedModelName ?? (r.product || t('settings.detect.unknownRadio')),
          port: r.portName,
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
        ? t('settings.detect.flex.applied', { radio: named, ip: f.ip })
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
  const saveForm = async (
    payload: NonNullable<typeof form>,
    forced: Partial<Settings> = {},
    changes: Partial<Settings> = stationWideChanges(payload),
  ) => {
    const saved = await patchSettings((live) => {
      const whole: Partial<Settings> = {
        ...payload,
        fdActive: 'fdActive' in changes ? payload.fdActive : live.fdActive,
        fdEvent: 'fdEvent' in changes ? payload.fdEvent : live.fdEvent,
      }
      const sent: Partial<Settings> = { ...(live.activeRadio === payload.activeRadio ? changes : whole), ...forced }
      if ('js8HbAckDeny' in sent) {
        sent.js8HbAckDeny = mergeListEdit(savedRef.current?.js8HbAckDeny ?? [], payload.js8HbAckDeny ?? [], live.js8HbAckDeny ?? [])
      }
      if (sent.osn) sent.osn = mergeKeyEdits(savedRef.current?.osn, sent.osn, live.osn)
      return sent
    })
    // A no on the network's decodes switch, saved, is the operator's answer: the page about the decodes is
    // not shown afterwards (shell/osnRule.ts).
    if (osnHeardChoice === false) markOsnHeardSeen()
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
  const persistRadioForm = async (next: NonNullable<typeof form>, forced: Partial<Settings> = {}) => {
    // Every save moves whatever the backend derives from the saved settings — today the
    // contest role preview, which is why it reads this rather than the form.
    setSavedTick((n) => n + 1)
    // What this Save changes, against the form as it was read: asked again below, of the station.
    const changed = changedSince(savedRef.current, next) as Record<string, unknown>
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
      await saveForm({ ...withActiveRadioConfig(next), mycall }, forced, rest)
      await patchRadio(editingRadioId, (stored) => radioPatch({ ...stored, ...radio }))
    } else {
      await saveForm({ ...next, mycall: next.mycall.trim().toUpperCase() }, forced)
    }
    // The form's `radios` is a copy, and the writes above changed the profiles it copies, so take
    // it again. Edit loads a radio from this copy and `withActiveRadioConfig` writes the operating
    // radio back from it: left stale, a saved baud, port or sound card came back on the radio
    // re-opened for Edit, and the operating radio's went back at the next save of the other one.
    // The station's record of the TX cards, too: the "" a pick put there asked for one read, at this
    // Save, and must not ride a later save, when the cards may have been renumbered since.
    const read = await getSettings()
    const { radios, txCardModels } = read
    // …and the radio on the form's "Data modes use plain SSB" as the station now holds it: the save
    // that gives a radio its first model starts it ON for a radio with no DATA mode (a TS-480), so
    // the switch shows what that radio will be commanded in.
    const shown = radios?.find((r) => r.id === (editingRadioId ?? next.activeRadio))
    const plainSsb = shown ? { dataModesPlainSsb: shown.dataModesPlainSsb } : {}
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
    setForm((prev) => (prev ? { ...prev, radios, txCardModels, ...plainSsb, ...kept } : prev))
    // The baseline the next Save is diffed against (`saveForm`) holds the radio fields as the form
    // now holds them: the radio on the form, whichever it is, so only the operator's next edit of it
    // reads as a change. (The station-wide save of a form showing another radio leaves the radio
    // fields out, so the radio in use's drive and gain, moved in the cockpit since, are not sent.)
    // Test CAT and Auto-test save through here too, so the radio fields move here for every caller;
    // `commitSave` then takes the whole of what this returns.
    const saved = { ...next, radios, txCardModels, ...plainSsb, ...kept }
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...radioPatch(saved), radios, txCardModels }
    return saved
  }

  // A station-wide save (LoTW/eQSL credentials, config profiles) that must NOT carry the rig
  // form's radio fields — while editing a non-active radio those describe the wrong radio, and
  // the backend would fold them into the active profile. Restore the active radio's own config
  // into the payload so the fold is a no-op; everything station-wide still persists.
  const withActiveRadioConfig = (next: NonNullable<typeof form>) => {
    const active = next.radios?.find((r) => r.id === next.activeRadio)
    return active ? { ...next, ...radioPatch(active) } : next
  }

  // Test CAT (WSJT-X-style): save the form first so the radio loop reconfigures
  // (launching rigctld for CAT) from these exact values, then probe the rig and
  // show a green/red result with the read frequency or a specific error.
  const handleTestCat = async () => {
    if (!form) return
    if (!form.mycall.trim()) {
      setError(t('settings.cat.callsignRequired'))
      return
    }
    setCatTesting(true)
    setCatResult(null)
    setError(null)
    try {
      await persistRadioForm(form)
      onSaved?.()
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
  const handleAutoTestPorts = async (base?: typeof form) => {
    const f = base ?? form
    if (!f) return
    setCatTesting(true)
    setAutoTestSecs(0)
    setCatResult(null)
    setError(null)
    try {
      // Probe on behalf of the radio being CONFIGURED, not the one being operated — its Hamlib
      // model is what seeds a bridge-chip port, and an Icom answers only at its own CI-V address.
      const r = await probeCatPorts(editingRadioId ?? f.activeRadio)
      if (r.found) {
        // Apply port + baud (confirmed working). Only trust the MODEL when it wasn't a guess — a
        // seeded common-rig probe can be answered by a same-family sibling (FT-991A on the FTDX10
        // probe), so keep the operator's Rig Model rather than persisting a wrong one.
        const next = {
          ...f,
          serialPort: r.portName,
          baud: r.baud,
          pttMethod: 'cat',
          ...(r.modelSeeded
            ? {}
            : { rigModel: r.model, rigModelName: r.modelName }),
        }
        setForm(next)
        await persistRadioForm(next)
        onSaved?.()
        setCatResult({ ok: true, detail: `✓ ${r.detail}` })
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
    const merged = mergeProfile(await getSettings(), p.settings)
    setForm(merged)
    setOsnHeardChoice(null)
    // A profile is a whole-station config, so the form no longer describes whichever radio was
    // being edited — drop back to the active radio (the MACHINE's, never the profile's).
    setEditingRadioId(merged.activeRadio)
    await setSettings(merged)
    onSaved?.()
    pushToast(t('settings.profiles.loaded', { name: p.name }), 'success')
  }

  const handleDeleteProfile = () => {
    if (!selectedProfile) return
    setProfiles(deleteProfile(selectedProfile))
    setSelectedProfile('')
  }

  const onSaveLotwPassword = async () => {
    if (!lotwPw) return
    const ok = await withErrorToast(async () => {
      await setLotwPassword(lotwPw)
      return true
    }, t('settings.connections.lotw.password.saveFailed'))
    if (ok) {
      setLotwPw('')
      pushToast(t('settings.connections.lotw.password.saved'), 'success')
    }
  }

  const onSetIcomLanPassword = async () => {
    if (!icomLanPw || icomLanRadioId == null) return
    const ok = await withErrorToast(async () => {
      await setIcomLanPassword(icomLanRadioId, icomLanPw)
      return true
    }, t('settings.rigControl.icomLan.password.saveFailed'))
    if (ok) {
      setIcomLanPw('')
      setIcomLanPwSaved(true)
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

  const onForgetLotwPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearLotwPassword()
      return true
    }, t('settings.connections.lotw.password.clearFailed'))
    if (ok) {
      setLotwPw('')
      pushToast(t('settings.connections.lotw.password.cleared'), 'success')
    }
  }

  // `fromScratch`: Download everything again has just emptied the sync cursor, and this form
  // still holds the one it loaded. A save that sends the whole form (the active radio changed
  // elsewhere since it loaded) would put that cursor back before the download read it, so the
  // save carries the empty one. Resolves to whether the download finished.
  const onSyncLotw = async (fromScratch = false): Promise<boolean> => {
    if (!form || downloading) return false
    setLotwSyncing(true)
    // Persist the form first so the download runs against the username the user
    // sees — the backend reads SAVED settings, not the in-form draft (and a
    // username change resets the sync cursor). Mirrors how Test CAT saves first.
    // This is a station-wide save, so it must not carry the rig form's radio fields.
    const r = await withErrorToast(async () => {
      await saveForm({
        ...withActiveRadioConfig(form),
        mycall: form.mycall.trim().toUpperCase(),
        ...(fromScratch ? { lotwLastQsl: '' } : {}),
      })
      return downloadLotwReport()
    }, t('settings.connections.lotw.sync.failed'))
    setLotwSyncing(false)
    if (r) {
      // ONE sentence with its two optional clauses interpolated whole — each clause is its own
      // catalog entry, so neither is a fragment a translator has to reassemble.
      const orphans = r.orphans.length
        ? t('settings.connections.sync.unmatched', { count: r.orphans.length })
        : ''
      const promoted = r.promoted
        ? t('settings.connections.lotw.sync.promoted', { count: r.promoted })
        : ''
      pushToast(
        t('settings.connections.lotw.sync.done', {
          confirmed: r.newlyConfirmed,
          credited: r.newlyCredited,
          promoted,
          unmatched: orphans,
        }),
        r.orphans.length ? 'info' : 'success',
      )
      onSaved?.()
    }
    return !!r
  }

  // Download everything again: for confirmations an earlier download never brought (a first
  // download that asked LoTW for too little, after which the cursor went on from there). It
  // empties only the sync cursor, then starts the download Download confirmations runs, which
  // asks for the whole history once. A download that cannot start or fails leaves the cursor
  // empty, so the next one still asks for everything, and the toast says so.
  const onRedownloadLotw = async () => {
    if (downloading) return
    const yes = await confirmDialog({
      title: t('settings.confirmations.lotw.redownload.confirm.title'),
      body: t('settings.confirmations.lotw.redownload.confirm.body'),
      confirmLabel: t('settings.confirmations.lotw.redownload.action'),
    })
    if (!yes) return
    const ok = await withErrorToast(async () => {
      await resetLotwCursor()
      return true
    }, t('settings.connections.lotw.redownload.failed'))
    if (!ok) return
    if (!(await onSyncLotw(true))) {
      pushToast(t('settings.connections.lotw.redownload.pending'), 'info')
    }
  }

  // The FIRST login saved for QRZ Logbook, ClubLog or eQSL turns its upload on, and its catch-up
  // would send every contact never sent there — an imported log included, since an import marks
  // nothing as sent. So it asks first, and the default (the button that has the focus, and what
  // Escape, a click outside or a dialog that cannot open all answer) is "Only contacts made from
  // now on". `true` sends them, as a save did before. A login saved over a stored one, or one whose
  // upload switch is already on, asks nothing (`undefined`: the backend changes nothing either).
  // With nothing waiting there is nothing to ask, and the answer is "from now on", so a log
  // imported later is not sent by the next save. A count that cannot be read is no answer, and no
  // question asked: the backend then saves as it always did, with no start point.
  const askSendOld = async (
    service: 'qrz' | 'clublog' | 'eqsl',
    name: string,
  ): Promise<boolean | undefined> => {
    let owed: number | null
    try {
      owed = await uploadBacklog(service)
    } catch (err) {
      // Refused through a stream: the save stops here. It would go out after this await, when the
      // stream's press is over and nothing is left to refuse it by. Matched by its code.
      if ((err as { code?: unknown } | null)?.code === AT_SHACK_ONLY) throw err
      return undefined
    }
    if (owed == null) return undefined
    if (owed === 0) return false
    return confirmDialog({
      title: t('settings.connections.backlog.title', { count: owed, service: name }),
      body: t('settings.connections.backlog.body', { service: name }),
      confirmLabel: t('settings.connections.backlog.send'),
      cancelLabel: t('settings.connections.backlog.fromNow'),
    })
  }

  const onSaveEqslPassword = async () => {
    if (!eqslPw) return
    const ok = await withErrorToast(async () => {
      const sendOld = await askSendOld('eqsl', 'eQSL')
      await setEqslPassword(eqslPw, sendOld)
      return true
    }, t('settings.connections.eqsl.password.saveFailed'))
    if (ok) {
      setEqslPw('')
      updateBool('eqslUpload', true)
      pushToast(t('settings.connections.eqsl.password.saved'), 'success')
    }
  }

  const onForgetEqslPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearEqslPassword()
      return true
    }, t('settings.connections.eqsl.password.clearFailed'))
    if (ok) {
      setEqslPw('')
      updateBool('eqslUpload', false)
      pushToast(t('settings.connections.eqsl.password.cleared'), 'success')
    }
  }

  const onSyncEqsl = async () => {
    if (!form || downloading) return
    setEqslSyncing(true)
    // Save the form first so the download uses the username the user sees (the
    // backend reads SAVED settings; a username change resets the cursor).
    // Station-wide save: must not carry the rig form's radio fields (see onSyncLotw).
    const r = await withErrorToast(async () => {
      await saveForm({
        ...withActiveRadioConfig(form),
        mycall: form.mycall.trim().toUpperCase(),
      })
      return downloadEqslReport()
    }, t('settings.connections.eqsl.sync.failed'))
    setEqslSyncing(false)
    if (r) {
      const orphans = r.orphans.length
        ? t('settings.connections.sync.unmatched', { count: r.orphans.length })
        : ''
      // eQSL is non-award-grade, so report newlyConfirmedAny (newlyConfirmed is
      // award-only and always 0 for eQSL).
      pushToast(
        t('settings.connections.eqsl.sync.done', {
          confirmed: r.newlyConfirmedAny,
          unmatched: orphans,
        }),
        r.orphans.length ? 'info' : 'success',
      )
      onSaved?.()
    }
  }

  const onSaveQrzPassword = async () => {
    if (!qrzPw) return
    const ok = await withErrorToast(async () => {
      await setQrzPassword(qrzPw)
      return true
    }, t('settings.connections.qrz.password.saveFailed'))
    if (ok) {
      setQrzPw('')
      pushToast(t('settings.connections.qrz.password.saved'), 'success')
    }
  }

  const onForgetQrzPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearQrzPassword()
      return true
    }, t('settings.connections.qrz.password.clearFailed'))
    if (ok) {
      setQrzPw('')
      pushToast(t('settings.connections.qrz.password.cleared'), 'success')
    }
  }

  const onSaveHamqthPassword = async () => {
    if (!hamqthPw) return
    const ok = await withErrorToast(async () => {
      await setHamqthPassword(hamqthPw)
      return true
    }, t('settings.connections.hamqth.password.saveFailed'))
    if (ok) {
      setHamqthPw('')
      pushToast(t('settings.connections.hamqth.password.saved'), 'success')
    }
  }

  const onForgetHamqthPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearHamqthPassword()
      return true
    }, t('settings.connections.hamqth.password.clearFailed'))
    if (ok) {
      setHamqthPw('')
      pushToast(t('settings.connections.hamqth.password.cleared'), 'success')
    }
  }

  const onRefreshCallbookCall = async () => {
    const call = refreshCall.trim().toUpperCase()
    if (!call) return
    setRefreshingCall(true)
    const ok = await withErrorToast(async () => {
      await callbookRefresh(call)
      return true
    }, t('settings.confirmations.callbookCache.refresh.failed'))
    setRefreshingCall(false)
    if (ok) {
      setRefreshCall('')
      pushToast(t('settings.confirmations.callbookCache.refresh.done', { call }), 'success')
      callbookCacheCount()
        .then((n) => setCallbookCount(typeof n === 'number' ? n : null))
        .catch(() => {})
    }
  }

  const onClearCallbookCache = async () => {
    const ok = await withErrorToast(async () => {
      await callbookCacheClear()
      return true
    }, t('settings.confirmations.callbookCache.clear.failed'))
    if (ok) {
      setCallbookCount(0)
      pushToast(t('settings.confirmations.callbookCache.clear.done'), 'success')
    }
  }

  const onSaveQrzLogbookKey = async () => {
    if (!qrzKey) return
    const ok = await withErrorToast(async () => {
      const sendOld = await askSendOld('qrz', 'QRZ Logbook')
      await setQrzLogbookKey(qrzKey, sendOld)
      return true
    }, t('settings.connections.qrz.key.saveFailed'))
    if (ok) {
      setQrzKey('')
      updateBool('qrzLogbookUpload', true)
      pushToast(t('settings.connections.qrz.key.saved'), 'success')
    }
  }

  const onForgetQrzLogbookKey = async () => {
    const ok = await withErrorToast(async () => {
      await clearQrzLogbookKey()
      return true
    }, t('settings.connections.qrz.key.clearFailed'))
    if (ok) {
      setQrzKey('')
      updateBool('qrzLogbookUpload', false)
      pushToast(t('settings.connections.qrz.key.cleared'), 'success')
    }
  }

  const onSyncQrz = async () => {
    setQrzSyncing(true)
    // Two-way pull: FETCH the online QRZ logbook and merge it in (new QSOs +
    // confirmations). Uses the saved Logbook API key, so no form save is needed.
    const r = await withErrorToast(syncQrz, t('settings.connections.qrz.sync.failed'))
    setQrzSyncing(false)
    if (r) {
      const added = r.added ?? 0
      const orphans = r.orphans.length
        ? t('settings.connections.sync.unmatched', { count: r.orphans.length })
        : ''
      // QRZ-native confirmations are non-award-grade, so report newlyConfirmedAny.
      // `count` is the added QSOs — it picks the plural form as well as filling the slot.
      pushToast(
        t('settings.connections.qrz.sync.done', {
          count: added,
          confirmed: r.newlyConfirmedAny,
          unmatched: orphans,
        }),
        'success',
      )
      onSaved?.()
    }
  }

  const onSaveClublogPassword = async () => {
    if (!clublogPw) return
    const ok = await withErrorToast(async () => {
      const sendOld = await askSendOld('clublog', 'ClubLog')
      await setClublogPassword(clublogPw, sendOld)
      return true
    }, t('settings.connections.clublog.password.saveFailed'))
    if (ok) {
      setClublogPw('')
      updateBool('clublogUpload', true)
      pushToast(t('settings.connections.clublog.password.saved'), 'success')
    }
  }

  const onForgetClublogPassword = async () => {
    const ok = await withErrorToast(async () => {
      await clearClublogPassword()
      return true
    }, t('settings.connections.clublog.password.clearFailed'))
    if (ok) {
      setClublogPw('')
      updateBool('clublogUpload', false)
      pushToast(t('settings.connections.clublog.password.cleared'), 'success')
    }
  }

  const onSaveHrdlogCode = async () => {
    if (!hrdlogCode) return
    const ok = await withErrorToast(async () => {
      await setHrdlogCode(hrdlogCode)
      return true
    }, t('settings.connections.hrdlog.code.saveFailed'))
    if (ok) {
      setHrdlogCodeField('')
      updateBool('hrdlogUpload', true)
      pushToast(t('settings.connections.hrdlog.code.saved'), 'success')
    }
  }

  const onForgetHrdlogCode = async () => {
    const ok = await withErrorToast(async () => {
      await clearHrdlogCode()
      return true
    }, t('settings.connections.hrdlog.code.clearFailed'))
    if (ok) {
      setHrdlogCodeField('')
      updateBool('hrdlogUpload', false)
      pushToast(t('settings.connections.hrdlog.code.cleared'), 'success')
    }
  }

  const onSaveWrlKey = async () => {
    if (!wrlKey) return
    // set_wrl_key VALIDATES against the live service and resolves the destination
    // logbook before saving — a bad key fails here with a real message, not on the
    // first QSO.
    await withErrorToast(async () => {
      await setWrlKey(wrlKey)
      setWrlKeyField('')
      updateBool('wrlUpload', true)
      pushToast(t('settings.confirmations.wrl.key.saved'), 'success')
    }, t('settings.confirmations.wrl.key.saveFailed'))
  }
  const onForgetWrlKey = async () => {
    await withErrorToast(async () => {
      await clearWrlKey()
      updateBool('wrlUpload', false)
      pushToast(t('settings.confirmations.wrl.key.cleared'), 'info')
    }, t('settings.confirmations.wrl.key.clearFailed'))
  }
  // First-time WRL users arrive with an existing log (the operator: 11k QSOs). WRL's
  // API takes ONE contact per call and caps writes at 5,000/day — their own docs say
  // bulk history belongs in their ADIF import, so the affordance here is the file,
  // not a three-day API drip.
  const onExportForWrl = async () => {
    await withErrorToast(async () => {
      const exported = await exportGeneralLog('adif')
      const path = await saveTextToDownloads('nexus-log-for-wrl.adi', exported.text)
      pushToast(t('settings.confirmations.wrl.export.done', { path }), 'success', 8000)
      sayExportLacks([exported])
    }, t('settings.confirmations.wrl.export.failed'))
  }

  const onSaveRbToken = async () => {
    if (!rbToken) return
    const ok = await withErrorToast(async () => {
      await setRepeaterbookToken(rbToken)
      return true
    }, t('settings.connections.repeaterbook.token.saveFailed'))
    if (ok) {
      setRbTokenField('')
      pushToast(t('settings.connections.repeaterbook.token.saved'), 'success')
    }
  }

  const onForgetRbToken = async () => {
    const ok = await withErrorToast(async () => {
      await setRepeaterbookToken('')
      return true
    }, t('settings.connections.repeaterbook.token.clearFailed'))
    if (ok) {
      setRbTokenField('')
      pushToast(t('settings.connections.repeaterbook.token.cleared'), 'success')
    }
  }

  const onSaveCloudlogKey = async () => {
    if (!cloudlogKey) return
    const ok = await withErrorToast(async () => {
      await setCloudlogKey(cloudlogKey)
      return true
    }, t('settings.connections.cloudlog.key.saveFailed'))
    if (ok) {
      setCloudlogKeyField('')
      pushToast(t('settings.connections.cloudlog.key.saved'), 'success')
    }
  }

  const onForgetCloudlogKey = async () => {
    const ok = await withErrorToast(async () => {
      await clearCloudlogKey()
      return true
    }, t('settings.connections.cloudlog.key.clearFailed'))
    if (ok) {
      setCloudlogKeyField('')
      pushToast(t('settings.connections.cloudlog.key.cleared'), 'success')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form) return
    if (!form.mycall.trim()) {
      // Don't dead-end on another tab: route the operator to where the fix is instead of a
      // silently-greyed Save button with a context-free "required" error.
      setTab('station')
      setError(t('settings.save.callsignFirst'))
      return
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
    if (positionNameMissing(savedRef.current, form)) {
      setTab('contesting')
      setError(t('settings.save.fdPositionName'))
      setPosNameInvalid(true)
      return
    }
    // JS8Call will not let @APRSIS or @JS8NET be joined as a group: while either is in the Groups
    // field its Settings refuses OK, whatever else changed ("%1 is a group that cannot be joined",
    // Configuration.cpp:2449-2453, asked by accept() at :2595), reading the field upper-cased. So
    // does this Save, a settings file from a Nexus that accepted one included. Only this Save:
    // the switches here that save on the click, a cockpit's own settings and the backend's own
    // writers (window places, band and rig state) never pass through it, and the engine never
    // joins the group either way.
    const unjoinable = (form.js8Groups ?? [])
      .map((g) => g.trim().toUpperCase())
      .find((g) => JS8_UNJOINABLE_GROUPS.includes(g))
    if (unjoinable) {
      setTab('js8')
      setError(t('settings.save.js8GroupCannotJoin', { group: unjoinable }))
      return
    }
    // JS8Call's Settings refuse a CQ message that is not empty, does not start with CQ and does not
    // hold the callsign (Configuration.cpp:3003-3008), and so does this Save.
    if (js8CqTextRefused(form.js8CqText ?? '', form.mycall ?? '')) {
      setTab('js8')
      setError(t('settings.save.js8CqText'))
      return
    }
    // "Share this radio with other programs" and "Share by TCI" on one port: whichever starts
    // second cannot have it, and the operator would find out from a refusal in the log. Refused ON
    // THE CHANGE, as the position name is: a station that already holds the two on one port (an
    // older file, or a computer driving the station, where both are the station's) still saves
    // everything else.
    const portClash = sharePortClash(form)
    if (portClash !== null && portClash !== sharePortClash(savedRef.current)) {
      setTab('radio')
      setError(t('settings.save.tciServerPortClash', { port: portClash }))
      return
    }
    // Check the RADIO before saving it. Until now the callsign was the only validated field, so
    // every way of getting the rig wrong saved silently and then behaved like broken hardware —
    // the symptom always shows up far from the cause. Errors block and name the fix; warnings are
    // stated and the operator proceeds, because an unusual-but-correct station must never be
    // locked out of its own configuration by a heuristic.
    const rigProblems = checkRigForm(
      form,
      serialPorts,
      portlessRigModels,
      portInfos,
      audioInfos,
      icomLanPwSaved,
    )
    setRigChecks(rigProblems)
    if (blocks(rigProblems)) {
      setTab('radio')
      setError(
        rigProblems.find((c) => c.level === 'error')?.message ?? t('settings.save.checkRadio'),
      )
      return
    }
    // ⭐ A SAVE NEVER SWITCHES A RUNNING CONTEST. The station ends the running contest and starts the
    // picked one when a save carries a different pick (`save_switches_contest`); from this form that
    // was one stray click and a Save. While a contest runs the Event switch and the picker are locked,
    // so the only pick this form can hold against it is one made before it started: that Save is
    // refused whole, saying so. "Running" is the live station's (the snapshot), never this form's
    // copy. Switching is the contest setup's (Switch contest…), which asks first.
    const writing = changedSince(savedRef.current, form)
    if (fieldDay && 'fdEvent' in writing && ((writing.fdEvent ?? '').trim() || 'arrlfd') !== (fieldDay.event || 'arrlfd')) {
      setTab('contesting')
      setError(t('settings.save.contestRunning', { contest: contestName(fieldDay.event || 'arrlfd'), pick: pickedContest }))
      return
    }
    // ⭐ THE STATION'S CALL CHANGED WHILE A CONTEST ENTRY RUNS asks once before it saves (the
    // operator's decision, 2026-11-01): an entry is operated under one call (ARRL Field Day rules
    // 6.12 and 6.2), and its log and Cabrillo stay under the call it was started with. Asked of the
    // station's call only, never the operator at the key (`fdOperator`), whom a club rotates. A
    // Save that turns the contest off is the checklist's below, and asks nothing here.
    const entryCall = entryCallChanged(savedRef.current, form, fieldDay)
    if (
      entryCall &&
      !(await confirmDialog({
        title: t('settings.save.entryCall.title'),
        body: t('settings.save.entryCall.body', { call: entryCall }),
        confirmLabel: t('settings.save.entryCall.action'),
      }))
    ) {
      return
    }
    // ⭐ THE CONTEST-OVER CHECKLIST (ContestOverDialog.tsx): a Save that turns Contest mode off
    // offers it FIRST and saves nothing until it is answered — the merge and the export need the
    // session the mode holds. "Now" is what this Save would leave: the live settings, with this
    // form's own changes. It says the club chip's count of contacts the host does not have yet.
    // With nothing to offer or say, the Save goes ahead as it always did.
    if (savedRef.current?.fdActive === true && !form.fdActive) {
      const live = await getSettings()
      const offer = contestOverOffer(
        { ...live, ...changedSince(savedRef.current, form) },
        fieldDay?.log?.length ?? 0,
        fieldDay?.event,
        fieldDay?.club?.queued ?? 0,
      )
      if (hasOffer(offer)) {
        setOverVia('save')
        setOverOffer(offer)
        return
      }
    }
    await commitSave(form).catch(() => {})
  }

  // Fields saved outside the form (the contest setup, Stop contest…): the form and its baseline both
  // take them, so the form neither shows them as unsaved nor sends its older values back on a Save.
  const adoptSaved = (written: Partial<Settings>) => {
    setForm((prev) => (prev ? { ...prev, ...written } : prev))
    if (savedRef.current) savedRef.current = { ...savedRef.current, ...written }
  }

  // ⭐ STOP CONTEST… — the end-of-contest checklist first (ContestOverDialog.tsx), against the settings
  // the station holds now; with nothing to offer or say, the mode simply goes off. Its own save of
  // the mode and the ticked put-backs alone, through the patch seam: the form's other edits stay
  // where they are, unsaved.
  const stopContest = async () => {
    setError(null)
    const live = await getSettings().catch((e) => {
      setError(String(e))
      return null
    })
    if (!live) return
    const offer = contestOverOffer(live, fieldDay?.log?.length ?? 0, fieldDay?.event, fieldDay?.club?.queued ?? 0, {
      missing: fieldDay?.cabrilloMissing,
      choices: rulesetPreview,
    })
    if (hasOffer(offer)) {
      setOverVia('stop')
      setOverOffer(offer)
      return
    }
    await stopTurnOff({}).catch((e) => setError(String(e)))
  }
  const stopTurnOff = async (putBack: Partial<Settings>) => {
    const written: Partial<Settings> = { ...putBack, fdActive: false }
    await patchSettings(() => written)
    adoptSaved(written)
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
      const saved = await persistRadioForm(next, forced)
      dirtyRef.current = false
      savedRef.current = saved
      setStatus('saved')
      onSaved?.()
    } catch (err) {
      setStatus('idle')
      // Surface the backend's actual message (Tauri rejects with the Err string) — e.g. the
      // dual-radio port-collision rejection tells the operator exactly which ports clash.
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
      setError(msg || t('settings.save.failed'))
      throw msg || t('settings.save.failed')
    }
  }

  // The checklist's "Turn off": the Save the operator pressed, with the ticked settings put back
  // (the merge, the export and Unassisted are done by then). The form shows what was put back.
  const turnOffWithChecklist = async (putBack: Partial<Settings>) => {
    if (!form) return
    const next = { ...form, ...putBack }
    await commitSave(next, putBack)
    setForm(next)
    setOverOffer(null)
  }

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

  // One feature row. Core features are always on and can't be switched, so they
  // show a static "always on" badge instead of a toggle — a locked switch next to
  // the real, toggleable settings just reads as broken.
  //
  // ⚠️ `f.label` and `f.oneLine` are the REGISTRY's words (`features/registry.ts`), rendered
  // and interpolated as values. They move with that registry, not with this panel.
  const featureRow = (f: FeatureDef) => {
    if (f.core) {
      return (
        <div className="settings-field" key={f.id}>
          <div className="settings-toggle">
            <span className="settings-label">{f.label}</span>
            <span className="feature-always-on">{t('settings.features.alwaysOn')}</span>
          </div>
          <span className="settings-hint">{f.oneLine}</span>
        </div>
      )
    }
    const on = features.enabled[f.id] !== false
    const depOff = f.dependsOn.find((d) => features.enabled[d] === false)
    return (
      <div className="settings-field" key={f.id}>
        <label className="settings-toggle">
          <span className="settings-label">{f.label}</span>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            className={`toggle${on ? ' on' : ''}`}
            onClick={() => features.toggle(f.id)}
            aria-label={
              on
                ? t('settings.features.toggle.aria.disable', { feature: f.label })
                : t('settings.features.toggle.aria.enable', { feature: f.label })
            }
          >
            <span className="toggle-knob" />
          </button>
        </label>
        <span className="settings-hint">
          {f.oneLine}
          {depOff &&
            ` ${t('settings.features.dependsOn', {
              feature: featureById(depOff as FeatureId)?.label ?? depOff,
            })}`}
        </span>
      </div>
    )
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
  // Voice-mic device picker: the enumerated INPUT list (it's a microphone), keeping the
  // saved selection visible even if it's since disappeared.
  const voiceMicOptions = form.voiceMicDevice && !audio.input.includes(form.voiceMicDevice)
    ? [form.voiceMicDevice, ...audio.input]
    : audio.input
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

  // Frequencies tab: last-wins override lookup for the stock table, plus
  // duplicate band+mode keys (flagged in the editor — the last row wins).
  const overrides = form.workingFrequencies ?? []
  const overrideByKey = new Map<string, number>()
  const dupKeys = new Set<string>()
  for (const o of overrides) {
    const k = `${o.band}|${o.mode}`
    if (overrideByKey.has(k)) dupKeys.add(k)
    overrideByKey.set(k, o.mhz)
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
  const fdSectionInvalid =
    form.fdSection.trim() !== '' && !FD_SECTION_CODES.has(form.fdSection.trim().toUpperCase())
  // …and WHY it isn't known, when the reason is that ARRL retired it. A saved `MAR`
  // was a valid section the last time its operator ran Field Day, so "isn't a known
  // section" reads as the app being wrong rather than as something to fix. This says
  // what the section was and which codes replaced it. Renames (GTA→GH, NT→TER) are
  // migrated at settings load, so in practice this is the Maritime split.
  const fdSectionRetired = fdSectionInvalid
    ? RETIRED_SECTIONS[form.fdSection.trim().toUpperCase()]
    : undefined
  // Why club sync cannot run the picked contest at all, or null when it can — shown beside
  // the switches before anybody turns one on. The station's preview answers for the SAVED
  // pick, so it is asked only while the form's pick is the saved one.
  // The station's preview answers for the SAVED pick, so it is asked only while the form's pick
  // is the saved one.
  const previewHere = (savedRef.current?.fdEvent ?? '') === (form.fdEvent ?? '') ? rulesetPreview : null
  const clubRefusalHere = contestClubRefusal(form.fdEvent, previewHere)
  // …and why the join a found event's click saved does not run, under the list after the click.
  // The click saves the address alone, so the join runs under the SAVED contest, whatever the
  // picker holds unsaved: asked of what is saved, as the click's name rule is.
  const joinRefusalHere = fdJoinsSaved > 0 ? contestClubRefusal(savedRef.current?.fdEvent, rulesetPreview) : null
  // Whether this laptop hosts a club event, so cannot join a found one: hosting is on in this form
  // (Join event at's own rule) or in what is saved (what the backend reads: a join address saved
  // while hosting is ignored until a Save turns hosting off).
  const hostingHere = !!form.fdHostEnable || savedRef.current?.fdHostEnable === true
  // The contest Contest mode starts, by its sponsor's name: the switch names it wherever it is
  // offered. A blank pick is ARRL Field Day, the contest a blank pick runs.
  const pickedContest = contestName(form.fdEvent?.trim() || 'arrlfd')
  // ⭐ THE EVENT VIEW: Contest, or one of the two Field Days. It is the pick itself, except while
  // "Contest" was chosen with a Field Day still picked (`contestView`): then the card asks for a
  // contest and everything below still belongs to the Field Day, the pick until a row is chosen.
  // While a contest runs the view is the pick's alone (the switch is locked).
  const onContest = !isFieldDay(form.fdEvent) || (contestView && !runningEvent)
  const noContestYet = onContest && isFieldDay(form.fdEvent)
  // A pick this form holds unsaved against the running contest (see the effect above `adoptSaved`).
  const pickAgainstRunning = runningEvent !== null && pickedEvent !== runningEvent
  const runningContest = runningEvent ? contestName(runningEvent) : ''
  const pickEvent = (id: string) => {
    setContestView(false)
    if (pickedEvent === id) return
    markDirty()
    setForm((prev) => (prev ? { ...prev, fdEvent: id } : prev))
  }
  // ⭐ THE TWO CARDS THE EVENT SWAPS: Field Day's (class, section, power) for the two Field Days,
  // Your station data for a contest. A search pick or a link to the one the Event hides draws it
  // anyway while it is the open target, with a line saying which event uses it: a place the operator
  // was sent to is always there. No setting changes either way; the hidden card's values stay.
  const fieldDayCard = isFieldDay(form.fdEvent) || targetOpens('field-day', openTarget)
  const stationCard = !isFieldDay(form.fdEvent) || targetOpens('contest-station', openTarget)
  // What the picked contest's exchange and log read, as the engine names them; null while not known.
  const pickSent = [rulesetPreview, pickFacts].find((f) => f?.event === pickedEvent)?.sentSettings ?? null
  // A contest that is not a Field Day and reads the ARRL section (Sweepstakes sends it; the ARRL
  // RTTY Roundup and the ARRL VHF contests head their log with it) gets the section's box under
  // Your station data. Asked of the engine (`sent_settings`), never of a list kept here.
  const pickReadsSection =
    !isFieldDay(form.fdEvent) && (pickSent ?? []).includes('fd_section')
  /** The ARRL section's box: one setting (`fdSection`) and one check, in Field Day's group for the
   *  two Field Days and under Your station data for another contest that reads it. Never both. */
  const fdSectionField = (hint: string) => (
    <label className="settings-field">
      <span className="settings-label">{t('settings.fieldDay.section.label')}</span>
      <input
        className={`settings-input mono${fdSectionInvalid ? ' invalid' : ''}`}
        type="text"
        value={form.fdSection}
        list="fd-section-list"
        aria-invalid={fdSectionInvalid}
        onChange={(e) => update('fdSection', upperTyped(e.target))}
        autoComplete="off"
        spellCheck={false}
      />
      <datalist id="fd-section-list">
        {FD_SECTION_OPTIONS.map((s) => (
          <option key={s.code} value={s.code}>{`${s.name} · ${s.division}`}</option>
        ))}
      </datalist>
      {fdSectionInvalid && (
        <span className="fd-section-warn" role="alert">
          {fdSectionRetired
            ? t('settings.fieldDay.section.retired', {
                section: form.fdSection.trim().toUpperCase(),
                name: fdSectionRetired.name,
                successors: fdSectionRetired.successors.join(', '),
              })
            : t('settings.fieldDay.section.invalid', { section: form.fdSection })}
        </span>
      )}
      <span className="settings-hint">{hint}</span>
    </label>
  )

  return (
    <SettingsOpenTarget.Provider value={openTarget}>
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
          // The ARRL section's one box is in Your station data for a contest that reads it, so a
          // search for it lands there, never on Field Day's card drawn without it.
          place={(hit) =>
            pickReadsSection && hit.section.id === 'field-day' && SECTION_BOX_KEYWORDS.includes(hit.matched)
              ? { ...hit, section: sectionById('contest-station')! }
              : hit
          }
          onPick={(where) => {
          // `target`, not `t` — `t` is the catalog lookup, and shadowing it here would make
          // the next translated string added inside this callback silently uncallable.
          const target = resolveTarget(where)
          if (!target) return
          setTab(target.tab)
          setOpenTarget(target.group ?? target.section ?? null)
        }} />
        <span className="settings-build" title={t('settings.panel.build.title')}>
          {t('settings.panel.build', { id: __BUILD_ID__ })}
        </span>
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
        onNotNow={() => setOverOffer(null)}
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
      <form className="settings-form" onSubmit={handleSubmit}>
        <SettingsStatusPane.Provider value={statusOn ? statusEl : null}>
        <div className="settings-frame" data-status={statusOn ? '' : undefined}>
        {/* THE TAB LIST: the eighteen tabs down the side, in the registry's four quiet groups. The
            groups are not tabs (no role, no link target); a group's word is a line from lg and a
            hairline below it. One tablist: Up and Down walk it, Home and End jump, and the move
            opens the tab, as a click does. Contesting is always visible (0.17.0 decision) —
            capability, not config, gates tabs. The loop variable is `tb`, not `t`: `t` is the
            catalog lookup this file calls. */}
        <div
          className="settings-tabs"
          role="tablist"
          aria-orientation="vertical"
          aria-label={t('settings.panel.tabs.aria')}
          onKeyDown={(e) => {
            const at = SETTINGS_TABS.findIndex((tb) => tb.id === tab)
            const n = SETTINGS_TABS.length
            const next =
              e.key === 'ArrowDown' ? (at + 1) % n
              : e.key === 'ArrowUp' ? (at - 1 + n) % n
              : e.key === 'Home' ? 0
              : e.key === 'End' ? n - 1
              : -1
            if (next < 0) return
            e.preventDefault()
            setTab(SETTINGS_TABS[next].id)
            const btn = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]
            btn?.focus({ preventScroll: true })
            btn?.scrollIntoView({ block: 'nearest' })
          }}
        >
          {TAB_GROUPS.map((g) => (
            <div key={g.id} className="settings-tabgroup" role="presentation" data-group={g.id}>
              <span className="settings-tabgroup-label" aria-hidden="true">{g.label()}</span>
              {SETTINGS_TABS.filter((tb) => tabById(tb.id)?.group === g.id).map((tb) => {
                const name = tb.labelKey ? t(tb.labelKey) : tb.label
                return (
                  <button
                    key={tb.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === tb.id}
                    tabIndex={tab === tb.id ? 0 : -1}
                    className={`settings-tab${tab === tb.id ? ' active' : ''}`}
                    // The full name, where a long one ends in an ellipsis in a narrow column.
                    title={name}
                    onClick={() => setTab(tb.id)}
                  >
                    {name}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <SettingsSectionList
          scroller={scrollRef}
          tab={tab}
          onPick={(id) => {
            // A second click on the same place scrolls again; a new one lands as a deep link does
            // (the effect below), opening a disclosure on the way.
            if (id === openTarget) document.getElementById(`settings-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
            else setOpenTarget(id)
          }}
        />
        <div className="settings-scroll" ref={scrollRef}>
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
          <div className="settings-cards">
          {/* ---- Workspace (UI-only prefs, applied live like the theme) ---- */}
          {tab === 'appearance' && (
          <fieldset className="settings-section" id="settings-workspace" {...fold('workspace')}>
            <legend>{t('settings.workspace.legend')}</legend>
            {/* THE LAYOUT, Full or Simple, above the looks (components/SettingsLayoutRow): the main window's own
                choice, so it is offered where this panel is the main window's (the looks' own condition). */}
            {onFieldModeChange && <SettingsLayoutRow />}
            {/* THE ONE-TAP LOOKS, first on the tab and the full width of it: each look is a set of
                the rows below and in Theme (features/looks.ts), named by reading them back. Offered
                only when the host wires all five settings a look sets. Read-only on the Remote,
                because a look writes Text size and Density, which are read-only there. */}
            {onFieldModeChange && onNightChange && onHighContrastChange && onTextSizeChange && textSize && (
              <SettingsLooks
                now={{ fieldMode, night, highContrast, textSize, density }}
                set={{
                  setFieldMode: onFieldModeChange,
                  setNight: onNightChange,
                  setHighContrast: onHighContrastChange,
                  setTextSize: onTextSizeChange,
                  setDensity: onDensityChange,
                }}
              />
            )}
            <div className="settings-grid">
              {/* LANGUAGE. Rendered only when a second catalog is actually installed — a picker
                  offering one language is a control that cannot do anything, and this app's
                  premise is that a setting exists because it changes something. It appears the
                  day a translation ships and not before. The native name is what a picker shows
                  (an operator looking for German is looking for "Deutsch"), with the tag beside
                  it for the ones that share a word. */}
              {languages.length > 1 && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.language.label')}</span>
                  <select
                    className="settings-input"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                    aria-label={t('settings.workspace.language.label')}
                  >
                    {languages.map((l) => (
                      <option key={l} value={l}>
                        {LOCALE_NATIVE_NAME[l] ?? l}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">{t('settings.workspace.language.hint')}</span>
                  <LocaleBetaNote className="settings-hint" />
                </div>
              )}
              <SettingsDateFormat value={form.dateFormat} onChange={(v) => update('dateFormat', v)} />
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.scale.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.workspace.scale.mode.aria')}
                >
                  <button
                    type="button"
                    className={`theme-chip${scaleMode === 'auto' ? ' active' : ''}`}
                    aria-pressed={scaleMode === 'auto'}
                    onClick={() => onScaleModeChange('auto')}
                  >
                    {t('settings.workspace.scale.auto')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${scaleMode !== 'auto' ? ' active' : ''}`}
                    aria-pressed={scaleMode !== 'auto'}
                    onClick={() => onScaleModeChange(scale)}
                  >
                    {t('settings.workspace.scale.manual')}
                  </button>
                </div>
                {scaleMode === 'auto' ? (
                  <>
                    <span className="settings-hint">
                      {t('settings.workspace.scale.cap.label')}
                    </span>
                    <div
                      className="theme-switcher"
                      role="group"
                      aria-label={t('settings.workspace.scale.cap.aria')}
                    >
                      {SCALE_STEPS.filter((s) => s >= 100).map((s) => {
                        // Disable chips this window can't reach: Auto never upscales
                        // past the fit, so every chip > autoCeil yields the SAME scale
                        // (the operator's "150 == 175" — a dead option). Re-enables
                        // when the window/monitor grows.
                        // Above the comfort-floor ceiling says that reason instead.
                        const overFloor = s > floorCeil
                        const unreachable = overFloor || s > autoCeil
                        return (
                          <button
                            key={s}
                            type="button"
                            className={`theme-chip${scaleCap === s ? ' active' : ''}`}
                            aria-pressed={scaleCap === s}
                            disabled={unreachable}
                            title={
                              overFloor
                                ? t('settings.workspace.scale.overFloor', { max: floorCeil })
                                : unreachable
                                  ? t('settings.workspace.scale.cap.unreachable', {
                                      fits: autoCeil,
                                      wanted: s,
                                    })
                                  : undefined
                            }
                            onClick={() => onScaleCapChange(s)}
                          >
                            {s}%
                          </button>
                        )
                      })}
                    </div>
                    {/* WHOLE messages, not one opening plus a tail: the second sentence
                        is a different answer in each case, and a sentence assembled from two
                        keys cannot be reordered by a translator who needs to. Shrink to fit off
                        has its own message, because Auto then never shrinks to fit. */}
                    <span className="settings-hint">
                      {!scaleShrink
                        ? t('settings.workspace.scale.auto.hint.noShrink', { scale, fits: autoCeil })
                        : autoCeil < 100
                          ? t('settings.workspace.scale.auto.hint.tooSmall', {
                              scale,
                              fits: autoCeil,
                            })
                          : autoCeil < MAX_STEP
                            ? t('settings.workspace.scale.auto.hint.limited', {
                                scale,
                                fits: autoCeil,
                              })
                            : t('settings.workspace.scale.auto.hint.full', { scale })}
                    </span>
                    {/* Shrink to fit: off (the default) holds Auto at 100 % or more from 1280 px
                        wide and lays the window out for its own size; on brings back the old fit,
                        which shrinks the whole UI to fit at any width. A hint label, like the cap's, so the row keeps
                        one settings-label. */}
                    {onScaleShrinkChange && (
                      <>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.shrink.label')}
                        </span>
                        <div
                          className="theme-switcher"
                          role="group"
                          aria-label={t('settings.workspace.scale.shrink.label')}
                        >
                          {(
                            [
                              [false, t('settings.workspace.scale.shrink.off')],
                              [true, t('settings.workspace.scale.shrink.on')],
                            ] as const
                          ).map(([on, label]) => (
                            <button
                              key={String(on)}
                              type="button"
                              className={`theme-chip${scaleShrink === on ? ' active' : ''}`}
                              aria-pressed={scaleShrink === on}
                              onClick={() => onScaleShrinkChange(on)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.shrink.hint')}
                        </span>
                      </>
                    )}
                    {/* The answer to the scaled-display prompt (useScaleFitNotice.ts), which asks
                        once: here it is seen and changed afterwards, applied live by useScale.
                        Under Auto, while the rule is live: with Shrink to fit on, or in a window
                        under 1280 wide, where Auto shrinks either way. A pinned scale is never
                        touched by it, and from 1280 wide with the shrink off both rules give 100 %. Its label
                        is a hint, like the cap's, so the row keeps one settings-label. */}
                    {(scaleShrink || narrow) && scaleFitRule && onScaleFitRuleChange && (
                      <>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.fit.label')}
                        </span>
                        <div
                          className="theme-switcher"
                          role="group"
                          aria-label={t('settings.workspace.scale.fit.aria')}
                        >
                          {(
                            [
                              ['scaled', t('settings.workspace.scale.fit.auto')],
                              ['classic', t('settings.workspace.scale.fit.off')],
                            ] as const
                          ).map(([rule, label]) => (
                            <button
                              key={rule}
                              type="button"
                              className={`theme-chip${scaleFitRule === rule ? ' active' : ''}`}
                              aria-pressed={scaleFitRule === rule}
                              onClick={() => onScaleFitRuleChange(rule)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <span className="settings-hint">
                          {t('settings.workspace.scale.fit.hint')}
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <div
                      className="theme-switcher"
                      role="group"
                      aria-label={t('settings.workspace.scale.aria')}
                    >
                      {SCALE_STEPS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`theme-chip${scale === s ? ' active' : ''}`}
                          aria-pressed={scale === s}
                          // Simple never draws below 100 % (useScale.ts `SIMPLE_FLOOR`): a smaller step is not offered there.
                          disabled={s > floorCeil || (layout === 'simple' && s < 100)}
                          title={
                            s > floorCeil
                              ? t('settings.workspace.scale.overFloor', { max: floorCeil })
                              : layout === 'simple' && s < 100
                                ? t('settings.workspace.scale.simpleFloor')
                                : undefined
                          }
                          onClick={() => onScaleModeChange(s)}
                        >
                          {s}%
                        </button>
                      ))}
                    </div>
                    <span className="settings-hint">
                      {t('settings.workspace.scale.manual.hint')}
                    </span>
                  </>
                )}
              </div>

              {/* #215: TEXT SIZE, directly under UI scale because it is the other size control —
                  scale magnifies everything (and so fits less), this grows the words and leaves
                  the layout at its size. Normal / Large / Larger, +0 / +12 / +25 %. */}
              {onTextSizeChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.textSize.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.textSize.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${textSize === 'normal' ? ' active' : ''}`}
                      aria-pressed={textSize === 'normal'}
                      onClick={() => onTextSizeChange('normal')}
                    >
                      {t('settings.workspace.textSize.normal')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${textSize === 'large' ? ' active' : ''}`}
                      aria-pressed={textSize === 'large'}
                      onClick={() => onTextSizeChange('large')}
                    >
                      {t('settings.workspace.textSize.large')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${textSize === 'larger' ? ' active' : ''}`}
                      aria-pressed={textSize === 'larger'}
                      onClick={() => onTextSizeChange('larger')}
                    >
                      {t('settings.workspace.textSize.larger')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.workspace.textSize.hint')}</span>
                </div>
              )}

              {/* #586: SCALE DIGITS SIZE, beside the other two size controls: only the numbers on the
                  frequency scale under every waterfall and scope grow (features/scaleDigits.ts),
                  on top of what UI scale gives them. Stored with the station; 100 % as it ships. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.scaleDigits.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.workspace.scaleDigits.label')}
                >
                  {SCALE_DIGITS_STEPS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`theme-chip${asScaleDigitsPct(form.scaleDigitsPct) === pct ? ' active' : ''}`}
                      aria-pressed={asScaleDigitsPct(form.scaleDigitsPct) === pct}
                      onClick={() => updateNum('scaleDigitsPct', pct)}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <span className="settings-hint">{t('settings.workspace.scaleDigits.hint')}</span>
              </div>

              {/* Four densities, each chip pressed for its OWN id: `guided` is Comfortable (it had
                  no writer before this row), Touch is Comfortable plus finger-sized targets. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.density.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.workspace.density.aria')}
                >
                  <button
                    type="button"
                    className={`theme-chip${density === 'guided' ? ' active' : ''}`}
                    aria-pressed={density === 'guided'}
                    onClick={() => onDensityChange('guided')}
                  >
                    {t('settings.workspace.density.guided')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${density === 'standard' ? ' active' : ''}`}
                    aria-pressed={density === 'standard'}
                    onClick={() => onDensityChange('standard')}
                  >
                    {t('settings.workspace.density.standard')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${density === 'dense' ? ' active' : ''}`}
                    aria-pressed={density === 'dense'}
                    onClick={() => onDensityChange('dense')}
                  >
                    {t('settings.workspace.density.dense')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${density === 'touch' ? ' active' : ''}`}
                    aria-pressed={density === 'touch'}
                    onClick={() => onDensityChange('touch')}
                  >
                    {t('settings.workspace.density.touch')}
                  </button>
                </div>
                <span className="settings-hint">{t('settings.workspace.density.hint')}</span>
              </div>
              {/* #253: an optional second clock in the top bar showing this computer's local
                  time. Per machine and off by default; UTC stays the station clock. */}
              {onLocalClockChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.localClock.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.localClock.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${!localClock ? ' active' : ''}`}
                      aria-pressed={!localClock}
                      onClick={() => onLocalClockChange(false)}
                    >
                      {t('settings.workspace.localClock.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${localClock ? ' active' : ''}`}
                      aria-pressed={localClock}
                      onClick={() => onLocalClockChange(true)}
                    >
                      {t('settings.workspace.localClock.on')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.workspace.localClock.hint')}</span>
                </div>
              )}
              {/* #343: how the TX meters are drawn — bars, or needles with a peak marker. Per
                  machine, Bars by default (txMeterStyle.ts); the meters read it themselves. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.txMeters.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.workspace.txMeters.label')}>
                  <button
                    type="button"
                    className={`theme-chip${txMeterStyle === 'bars' ? ' active' : ''}`}
                    aria-pressed={txMeterStyle === 'bars'}
                    onClick={() => setTxMeterStyle('bars')}
                  >
                    {t('settings.workspace.txMeters.bars')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${txMeterStyle === 'needle' ? ' active' : ''}`}
                    aria-pressed={txMeterStyle === 'needle'}
                    onClick={() => setTxMeterStyle('needle')}
                  >
                    {t('settings.workspace.txMeters.needle')}
                  </button>
                </div>
                <span className="settings-hint">{t('settings.workspace.txMeters.hint')}</span>
              </div>

              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.panes.label')}</span>
                <button type="button" className="settings-refresh" onClick={onResetLayout}>
                  {t('settings.workspace.panes.reset')}
                </button>
                <span className="settings-hint">{t('settings.workspace.panes.hint')}</span>
              </div>
            </div>
          </fieldset>
          )}

          {/* ---- Theme: the theme cards, and the rows that change how the theme paints ----
              High contrast, Night and Field mode moved here from Workspace with their rows
              unchanged (the look-and-feel redesign's Display sections), in the order they had. */}
          {tab === 'appearance' && ((theme && onThemeChange) || onHighContrastChange || onNightChange || onFieldModeChange) && (
          <fieldset className="settings-section" id="settings-theme" {...fold('theme')}>
            <legend>{t('settings.theme.legend')}</legend>
            {/* Theme lives in Settings, not the top bar (operator, 2026-08-10): Light/Dark/System
                is a set-once preference, and the bar keeps only the Field quick toggle. Three
                cards, each with a one-line personality (ThemeSwitcher.tsx), across the section's
                width rather than squeezed into one grid column, then the ten built-in themes
                in two groups (operator, 2026-09-27: "All ten"). */}
            {theme && onThemeChange && (
              <div className="settings-field settings-theme-field">
                <span className="settings-label">{t('settings.workspace.theme.label')}</span>
                <ThemeSwitcher theme={theme} skin={skin} onChange={onThemeChange} onSkinChange={onSkinChange} />
                <span className="settings-hint">{t('settings.workspace.theme.hint')}</span>
              </div>
            )}
            <div className="settings-grid">
              {/* #215: HIGH CONTRAST ON ITS OWN, directly under Theme because it modifies the
                  palette the row above picks. The reporter asked for larger type and stronger
                  contrast; the size half has finer controls than a switch could be (UI scale
                  and Text size, in Workspace above), so no "large text" boolean is offered here
                  and this row is contrast only. What it did NOT have was any way to reach these
                  tokens without field mode, which in auto scale mode moves the zoom too.

                  ⭐ IT DOES NOT FIGHT FIELD MODE. `data-contrast` is derived from both
                  (useFieldMode.ts) — either lights it, neither clears the other's stored
                  value, so leaving the field restores exactly the contrast the operator had
                  chosen. While field mode is on it is ALSO asking for these tokens, and this
                  row keeps showing the operator's own standing choice rather than the
                  effective state: the note below says so, so a row reading "Off" on a
                  high-contrast screen is explained instead of looking broken. Deliberately
                  not disabled — the standing preference is still theirs to set, and it is
                  what the screen falls back to the moment field mode goes off. */}
              {onHighContrastChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.contrast.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.contrast.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${!highContrast ? ' active' : ''}`}
                      aria-pressed={!highContrast}
                      onClick={() => onHighContrastChange(false)}
                    >
                      {t('settings.workspace.contrast.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${highContrast ? ' active' : ''}`}
                      aria-pressed={highContrast}
                      onClick={() => onHighContrastChange(true)}
                    >
                      {t('settings.workspace.contrast.on')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {fieldMode
                      ? t('settings.workspace.contrast.hint.field')
                      : t('settings.workspace.contrast.hint')}
                  </span>
                </div>
              )}
              {/* NIGHT, under High contrast: the other row that changes how the theme above it
                  paints (darker and warmer, whichever theme is on). A Settings row and NOT a
                  top-bar chip — the operator's pick; Field stays the only quick toggle. Auto goes
                  by the sun at the station's grid square, so with none it cannot work, and the
                  hint says so rather than leaving a switch that silently does nothing. */}
              {onNightChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.night.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.night.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${night === 'off' ? ' active' : ''}`}
                      aria-pressed={night === 'off'}
                      onClick={() => onNightChange('off')}
                    >
                      {t('settings.workspace.night.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${night === 'on' ? ' active' : ''}`}
                      aria-pressed={night === 'on'}
                      onClick={() => onNightChange('on')}
                    >
                      {t('settings.workspace.night.on')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${night === 'auto' ? ' active' : ''}`}
                      aria-pressed={night === 'auto'}
                      onClick={() => onNightChange('auto')}
                    >
                      {t('settings.workspace.night.auto')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {night !== 'auto'
                      ? t('settings.workspace.night.hint')
                      : nightGridKnown
                        ? t('settings.workspace.night.hint.auto')
                        : t('settings.workspace.night.hint.noGrid')}
                  </span>
                </div>
              )}
              {/* #215: Field mode, last in Theme: it is both — maximum contrast and larger type
                  in one switch — and its contrast half is this section's. It has been in the app
                  since 2026-08-09 and reachable only as a chip named "Field" in the top bar, so an
                  operator who came to Settings for a high-contrast or large-text setting found
                  the scale half and not the contrast half. The chip stays: this is the same
                  boolean (`useContrastPrefs().fieldMode`), not a second one. */}
              {onFieldModeChange && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.workspace.field.label')}</span>
                  <div
                    className="theme-switcher"
                    role="group"
                    aria-label={t('settings.workspace.field.label')}
                  >
                    <button
                      type="button"
                      className={`theme-chip${!fieldMode ? ' active' : ''}`}
                      aria-pressed={!fieldMode}
                      onClick={() => onFieldModeChange(false)}
                    >
                      {t('settings.workspace.field.off')}
                    </button>
                    <button
                      type="button"
                      className={`theme-chip${fieldMode ? ' active' : ''}`}
                      aria-pressed={fieldMode}
                      onClick={() => onFieldModeChange(true)}
                    >
                      {t('settings.workspace.field.on')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.workspace.field.hint')}</span>
                </div>
              )}
            </div>
          </fieldset>
          )}

          {/* ---- Colours: the colour roles (features/paletteRoles.ts) ----
              Right after Theme, whose cards pick the palette these presets retune. Only
              pre-checked presets, no hex field ("presets first, hex later", operator 2026-09-26);
              the transmit red, the alert orange and the Needed colours have no row at all. */}
          {tab === 'appearance' && palette && onPaletteChange && (
          <fieldset className="settings-section" id="settings-colours" {...fold('colours')}>
            <legend>{t('settings.colours.legend')}</legend>
            <span className="settings-hint">{t('settings.colours.hint')}</span>
            <SettingsColours palette={palette} skin={skin} paintedTheme={paintedTheme} onChange={onPaletteChange} />
          </fieldset>
          )}

          {/* ---- Decode highlighting: the signal standard's highlight list (tokens/signals.ts) ----
              Right after Colours: which meanings colour a decode row, in what colour and order, the
              WSJT-X way, from a preset. Its own section, as the colour roles' guard holds Colours to
              presets with no colour field; this list's colours are the decode meanings', never the
              transmit red, the critical orange or a role. */}
          {tab === 'appearance' && (
          <fieldset className="settings-section" id="settings-highlighting" {...fold('highlighting')}>
            <legend>{t('signals.list.label')}</legend>
            <SettingsHighlights />
          </fieldset>
          )}

          {/* ---- Waterfall & scopes: the palette pickers ----
              The same two settings as the pickers in the cockpit headers (waterfallPalette.ts): the
              palette Phone, CW, RTTY and SSTV share, and the FT waterfall's own. Here as well, so an
              operator who comes to Settings for the waterfall's colours finds them without opening a
              cockpit. Opening this writes nothing: a picker shows the stored value, or Turbo. On the
              Remote they are read-only like the rest of its Settings page (BrowserApplication.test's
              contract); the pickers in the cockpit headers still change the palette there. */}
          {tab === 'appearance' && (
          <fieldset className="settings-section" id="settings-waterfall-scopes" {...fold('waterfall-scopes')}>
            <legend>{t('settings.waterfallScopes.legend')}</legend>
            <div className="settings-grid">
              <p className="settings-note">{t('settings.waterfallScopes.note')}</p>
              <div className="settings-field">
                <span className="settings-label">{t('settings.waterfallScopes.shared.label')}</span>
                <PalettePicker
                  className="settings-input"
                  label={t('settings.waterfallScopes.shared.label')}
                />
                <span className="settings-hint">{t('settings.waterfallScopes.shared.hint')}</span>
              </div>
              <div className="settings-field">
                <span className="settings-label">{t('settings.waterfallScopes.ft.label')}</span>
                <PalettePicker
                  className="settings-input"
                  scope={FT_PALETTE_SCOPE}
                  label={t('settings.waterfallScopes.ft.label')}
                />
                <span className="settings-hint">{t('settings.waterfallScopes.ft.hint')}</span>
              </div>
            </div>
          </fieldset>
          )}

          {/* ---- Map & globe: the Logbook globe, and where the Connect map's own choices live ---- */}
          {tab === 'appearance' && (
          <fieldset className="settings-section" id="settings-map-globe" {...fold('map-globe')}>
            <legend>{t('settings.mapGlobe.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <p className="settings-note">{t('settings.mapGlobe.note')}</p>
              <label className="settings-field">
                <span className="settings-label">{t('settings.workspace.logbookGlobe.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={logbookGlobe}
                    onChange={(e) => setLogbookGlobe(e.target.checked)}
                    aria-label={t('settings.workspace.logbookGlobe.aria')}
                  />
                  <span className="settings-hint">{t('settings.workspace.logbookGlobe.hint')}</span>
                </span>
              </label>
              {/* STREET MAPS: shown only once the street map is offered (features/streetMaps.ts), and
                  never on the Remote page — a pack lives on the station's disk. */}
              <SettingsStreetMaps myGrid={form.mygrid} />
            </div>
          </fieldset>
          )}

          {/* ---- Windows: the pop-outs open at the last quit, opened again at start (features/windowReopen) ----
              Applies at once (no Save): it is read once, by the main window, at the next start. Desktop only: a
              browser has no windows of its own to reopen. */}
          {tab === 'appearance' && isTauri() && (
          <fieldset className="settings-section" id="settings-windows" {...fold('windows')}>
            <legend>{t('settings.windows.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <label className="settings-field">
                <span className="settings-label">{t('settings.windows.reopen.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={reopenWindows}
                    onChange={(e) => setReopenWindows(e.target.checked)}
                    aria-label={t('settings.windows.reopen.label')}
                  />
                  <span className="settings-hint">{t('settings.windows.reopen.hint')}</span>
                </span>
              </label>
            </div>
          </fieldset>
          )}

          {/* ---- Connect on the TV: the read-only LAN page ----
              The toggle IS the LAN opt-in, so the copy has to say plainly what it
              exposes and to whom. Its threat model is NOT the Field Day
              scoreboard's: that one is defensible partly because a contest log is
              already broadcast in clear on the air, and this is the station's own
              conditions picture. It carries the callsign, the grid and the
              propagation nowcast — never the dial, the log or the needs board. */}
          {tab === 'appearance' && (
          <fieldset className="settings-section" id="settings-connect-web" {...fold('connect-web')}>
            <legend>{t('settings.connectWeb.legend')}</legend>
            <label className="settings-field">
              <span className="settings-label">{t('settings.connectWeb.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.connectWeb}
                className={`toggle${form.connectWeb ? ' on' : ''}`}
                onClick={() => updateBool('connectWeb', !form.connectWeb)}
                aria-label={
                  form.connectWeb
                    ? t('settings.connectWeb.aria.disable')
                    : t('settings.connectWeb.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.connectWeb.hint')}</span>
            </label>
            <span className="settings-hint">{t('settings.connectWeb.exposes')}</span>
            {form.connectWeb && (
              <div className="settings-grid">
                <div className="settings-field">
                  <span className="settings-label">{t('settings.connectWeb.port.label')}</span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.connectWebPort ?? 7374}
                    onChange={(e) => {
                      markDirty()
                      setForm((prev) =>
                        prev ? { ...prev, connectWebPort: Number(e.target.value) || 7374 } : prev,
                      )
                    }}
                  />
                  <span className="settings-hint">{t('settings.connectWeb.port.hint')}</span>
                </div>
                <div className="settings-field">
                  <span className="settings-label">{t('settings.connectWeb.url.label')}</span>
                  {connectWeb?.running && connectWeb.url ? (
                    <>
                      <code className="rig-share-addr mono">{connectWeb.url}</code>
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => {
                          void navigator.clipboard?.writeText(connectWeb.url ?? '').catch(() => {})
                        }}
                      >
                        {t('settings.connectWeb.url.copy')}
                      </button>
                    </>
                  ) : (
                    <span className="settings-hint">
                      {connectWeb?.error ?? t('settings.connectWeb.url.pending')}
                    </span>
                  )}
                </div>
              </div>
            )}
          </fieldset>
          )}

          {/* ---- Features (modular toggles + goal profiles) ---- */}
          {tab === 'app' && (
          <fieldset className="settings-section" id="settings-features" {...fold('features')} {...cards('features')}>
            <legend>{t('settings.features.legend')}</legend>
            <div className="settings-field">
              <span className="settings-label">{t('settings.features.profile.label')}</span>
              <div
                className="theme-switcher settings-profiles"
                role="group"
                aria-label={t('settings.features.profile.aria')}
              >
                {PROFILE_LIST.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`theme-chip${features.profile === p.id ? ' active' : ''}`}
                    aria-pressed={features.profile === p.id}
                    title={p.blurb}
                    onClick={() => {
                      // Switching from a hand-tuned set discards it — confirm first.
                      void (async () => {
                        if (
                          features.profile !== 'custom' ||
                          (await confirmDialog({
                            // `p.label` is the profiles registry's word, interpolated as a value.
                            title: t('settings.features.profile.confirm.title', {
                              profile: p.label,
                            }),
                            body: t('settings.features.profile.confirm.body'),
                            confirmLabel: t('settings.features.profile.confirm.action'),
                            danger: true,
                          }))
                        ) {
                          features.applyProfile(p.id)
                        }
                      })()
                    }}
                  >
                    {p.label}
                  </button>
                ))}
                {features.profile === 'custom' && (
                  <span
                    className="theme-chip active"
                    aria-disabled="true"
                    title={t('settings.features.profile.custom.title')}
                  >
                    {t('settings.features.profile.custom.label')}
                  </span>
                )}
              </div>
              <span className="settings-hint">
                {features.profile === 'custom'
                  ? t('settings.features.profile.hint.custom')
                  : t('settings.features.profile.hint.preset')}
                {onRerunWizard && (
                  <>
                    {' '}
                    <button type="button" className="settings-linkbtn" onClick={onRerunWizard}>
                      {t('settings.features.rerunWizard')}
                    </button>
                  </>
                )}
              </span>
            </div>

            {/* Core spine first, as a locked group (spec §4.4). */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.features.core.title')}</span>
              <div className="settings-grid">{FEATURES.filter((f) => f.core).map(featureRow)}</div>
            </div>

            {/* Optional features, grouped by category. Field Day is NOT a plain feature
                toggle: what the Contest screen reveals is driven by the Contest mode switch
                (settings.fdActive), and that switch lives on the Contest screen and on the
                Contesting tab only, so it has no row here — and a category with no row left
                (Contesting) shows no group. */}
            {FEATURE_CATEGORY_ORDER.map((cat) => {
              // A `hidden` feature (Mail, hidden until it works: useFeatures) has no switch either,
              // unless this launch was started with NEXUS_MAIL_DEV=1.
              const inCat = FEATURES.filter(
                (f) => f.category === cat && !f.core && f.id !== 'fieldDay' && (!f.hidden || features.mailDev),
              )
              if (inCat.length === 0) return null
              return (
                <div className="settings-featgroup" key={cat}>
                  {/* ⚠️ The category is the REGISTRY's own vocabulary (`FeatureCategory` in
                      `features/registry.ts`). The union value is the group KEY; the word on
                      screen resolves through the registry, beside every feature label. */}
                  <span className="settings-featgroup-title">{featureCategoryLabel(cat)}</span>
                  <div className="settings-grid">
                    {inCat.map(featureRow)}
                  </div>
                </div>
              )
            })}
          </fieldset>
          )}

          {/* ---- App updates: the beta (pre-release) channel opt-in ---- */}
          {tab === 'app' && (
          <fieldset className="settings-section" id="settings-app-updates" {...fold('app-updates')}>
            <legend>{t('settings.betaUpdates.legend')}</legend>
            <label className="settings-field">
              <span className="settings-label">{t('settings.betaUpdates.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.betaUpdates}
                className={`toggle${form.betaUpdates ? ' on' : ''}`}
                onClick={() => toggleBetaUpdates(!form.betaUpdates)}
                aria-label={
                  form.betaUpdates
                    ? t('settings.betaUpdates.aria.disable')
                    : t('settings.betaUpdates.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.betaUpdates.hint')}</span>
            </label>
          </fieldset>
          )}

          {/* ---- Open Spotting Network (components/OsnSettings.tsx): both switches are form fields ---- */}
          {tab === 'app' && (
          <fieldset className="settings-section" id="settings-open-spotting-network" {...fold('open-spotting-network')}>
            <legend>{t('osn.settings.legend')}</legend>
            <OsnSettingsSection
              onOpenStation={() => setTab('station')}
              locked={locked('osn')}
              setAtStation={setAtStation('osn')}
              value={form.osn}
              saved={savedRef.current?.osn}
              heardChoice={osnHeardChoice}
              onHeardChoice={setOsnHeardChoice}
              onChange={(osn) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, osn } : prev))
              }}
            />
          </fieldset>
          )}

          {/* ---- Start at sign-in: launch Nexus when the operator signs in to this computer ---- */}
          {tab === 'app' && (
          <fieldset className="settings-section" id="settings-start-at-sign-in" {...fold('start-at-sign-in')}>
            <legend>{t('settings.launchAtLogin.legend')}</legend>
            <label className="settings-field">
              <span className="settings-label">{t('settings.launchAtLogin.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.launchAtLogin}
                className={`toggle${form.launchAtLogin ? ' on' : ''}`}
                onClick={() => toggleLaunchAtLogin(!form.launchAtLogin)}
                aria-label={
                  form.launchAtLogin
                    ? t('settings.launchAtLogin.aria.disable')
                    : t('settings.launchAtLogin.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.launchAtLogin.hint')}</span>
            </label>
            {launchAtLoginError && <p className="settings-note" role="alert">{launchAtLoginError}</p>}
          </fieldset>
          )}

          {/* ---- This computer: what belongs to the computer the operator sits at while it drives a
              station over this network (client mode), kept here and never sent to the station. Its
              Audio is the headset the station's audio plays on and the microphone. ---- */}
          {tab === 'app' && driving && (
          <fieldset className="settings-section" id="settings-this-computer" {...fold('this-computer')}>
            <legend>{t('settings.thisComputer.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.thisComputer.audio.title')}</span>
              <ThisComputerAudio />
            </div>
          </fieldset>
          )}

          {/* ---- Performance: Motion ----
              `useMotion` (App owns it) had no control in Settings before this: Reduce was reachable
              only through the computer's own reduce-motion setting. Per machine, like the theme. */}
          {tab === 'app' && onMotionChange && (
          <fieldset className="settings-section" id="settings-performance" {...fold('performance')}>
            <legend>{t('settings.performance.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <div className="settings-field">
                <span className="settings-label">{t('settings.performance.motion.label')}</span>
                <div
                  className="theme-switcher"
                  role="group"
                  aria-label={t('settings.performance.motion.label')}
                >
                  <button
                    type="button"
                    className={`theme-chip${motion === 'system' ? ' active' : ''}`}
                    aria-pressed={motion === 'system'}
                    onClick={() => onMotionChange('system')}
                  >
                    {t('settings.performance.motion.system')}
                  </button>
                  <button
                    type="button"
                    className={`theme-chip${motion === 'reduce' ? ' active' : ''}`}
                    aria-pressed={motion === 'reduce'}
                    onClick={() => onMotionChange('reduce')}
                  >
                    {t('settings.performance.motion.reduce')}
                  </button>
                </div>
                <span className="settings-hint">{t('settings.performance.motion.hint')}</span>
              </div>
              {/* #670: how the window is drawn, from the next start. Linux's desktop app only:
                  Windows and macOS draw with the graphics card already, and a browser has no
                  start of its own to change. */}
              {IS_LINUX && isTauri() && <SettingsGraphicsCard />}
            </div>
          </fieldset>
          )}

          {tab === 'app' && (
            <fieldset className="settings-section" id="settings-data-folder" {...fold('data-folder')}>
              <legend>{t('settings.dataFolder.legend')}</legend>
              {/* The warning first: a synced folder is the reason most operators come here, and it
                  is also the one way to lose contacts — two machines writing one log.adi through
                  Dropbox/OneDrive resolve as a conflicted copy, not a merge. */}
              <p className="settings-note">{t('settings.dataFolder.note')}</p>
              <div className="settings-field">
                <span className="settings-label">{t('settings.dataFolder.current.label')}</span>
                <span className="settings-input mono" role="status">{dataFolder?.current ?? '—'}</span>
                <span className="settings-hint">
                  {dataFolder?.source === 'env'
                    ? t('settings.dataFolder.source.env')
                    : dataFolder?.source === 'chosen'
                      ? t('settings.dataFolder.source.chosen')
                      : t('settings.dataFolder.source.default')}
                </span>
                {dataFolder?.chosen && dataFolder.chosen !== dataFolder.current && (
                  <span className="settings-hint" role="status">
                    {t('settings.dataFolder.pending', { path: dataFolder.chosen })}
                  </span>
                )}
                {/* C8 — the folder IN USE, which NEXUS_DATA_DIR and a hand-edited data-dir.json
                    both reach without passing the refusal below. Nexus will not relocate it by
                    itself: the log is in there, and opening the default folder instead would look
                    like the contacts had gone. So it says so, every time Settings is opened. */}
                {dataFolder?.network && (
                  <span className="settings-warn" role="status">
                    {t('settings.dataFolder.onNetwork')}
                  </span>
                )}
                {dataFolder?.syncSuspected && (
                  <span className="settings-warn" role="status">
                    {t('settings.dataFolder.onSync')}
                  </span>
                )}
              </div>
              <div className="settings-field">
                <span className="settings-label">{t('settings.dataFolder.path.label')}</span>
                <div className="settings-input-row">
                  <input
                    className="settings-input"
                    value={dataFolderPath}
                    onChange={(e) => setDataFolderPath(e.target.value)}
                    placeholder={dataFolder?.default ?? ''}
                    aria-label={t('settings.dataFolder.path.label')}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {/* Desktop only: the picker is an OS dialog, so there is nothing to open in a
                      browser. Hidden rather than disabled — a dead button reads as a fault, and
                      the field beside it still takes a typed path. */}
                  {isTauri() && (
                    <button
                      type="button"
                      className="settings-linkbtn"
                      onClick={() => void browseDataFolder()}
                      title={t('settings.dataFolder.browse.title')}
                    >
                      {t('settings.dataFolder.browse')}
                    </button>
                  )}
                </div>
                <div className="rig-share-row">
                  <button
                    type="button"
                    className="settings-linkbtn"
                    disabled={!dataFolderPath.trim()}
                    onClick={() => void chooseDataFolder(false)}
                    title={t('settings.dataFolder.use.title')}
                  >
                    {t('settings.dataFolder.use')}
                  </button>
                  <button
                    type="button"
                    className="settings-linkbtn"
                    disabled={!dataFolderPath.trim()}
                    onClick={() => void chooseDataFolder(true)}
                    title={t('settings.dataFolder.copy.title')}
                  >
                    {t('settings.dataFolder.copy')}
                  </button>
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() =>
                      void withErrorToast(async () => {
                        await clearDataFolder()
                        setDataFolderNote(t('settings.dataFolder.chosen'))
                        setDataFolderInfo(await getDataFolder())
                      }, t('settings.dataFolder.failed'))
                    }
                    title={t('settings.dataFolder.reset.title')}
                  >
                    {t('settings.dataFolder.reset')}
                  </button>
                </div>
                <span className="settings-hint">{t('settings.dataFolder.restart')}</span>
                {dataFolderNote && (
                  <span className="settings-hint" role="status">{dataFolderNote}</span>
                )}
              </div>
            </fieldset>
          )}

          {tab === 'app' && (
            <fieldset className="settings-section" id="settings-shared-log" {...fold('shared-log')}>
              <legend>{t('settings.sharedLog.legend')}</legend>
              <SharedLogSettings />
            </fieldset>
          )}

          {tab === 'app' && (
            <fieldset className="settings-section" id="settings-configurations" {...fold('configurations')}>
              <legend>{t('settings.configurations.legend')}</legend>
              <p className="settings-note">
                <T k="settings.configurations.note" tags={{ em: <em /> }} />
              </p>
              {/* Back up / restore the whole station (#28 item 4). MOVED here from Radio →
                  Transmit limits & sharing, unchanged: same handlers, same catalog keys, same
                  markup. Backing up a whole station has nothing to do with transmit limits, and
                  that mismatch is why operators did not find it — the registry's own comment on
                  that section already said so. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.transmit.backup.label')}</span>
                <div className="rig-share-row">
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() =>
                      withErrorToast(async () => {
                        // The station's bundle, with the look on screen added beside it.
                        const text = withAppearance(await exportSettingsBundle(), appearanceNow())
                        const stamp = new Date().toISOString().slice(0, 10)
                        // The FILE NAME is invariant (batch 8): a translated word in it would
                        // reduce a non-Latin locale's backup to `nexus-settings-.json`.
                        const path = await saveTextToDownloads(`nexus-settings-${stamp}.json`, text)
                        pushToast(t('settings.transmit.backup.done', { path }), 'success')
                      }, t('settings.transmit.backup.failed'))
                    }
                    title={t('settings.transmit.backup.title')}
                  >
                    {t('settings.transmit.backup.action')}
                  </button>
                  {/* #306: the same file, in a folder the operator picks. The dialog opens in
                      Downloads with the dated name filled in; cancelling saves nothing. */}
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() =>
                      withErrorToast(async () => {
                        const text = withAppearance(await exportSettingsBundle(), appearanceNow())
                        const stamp = new Date().toISOString().slice(0, 10)
                        const path = await saveTextAs(`nexus-settings-${stamp}.json`, text)
                        if (path) pushToast(t('settings.transmit.backup.done', { path }), 'success')
                      }, t('settings.transmit.backup.failed'))
                    }
                    title={t('settings.transmit.backup.saveAs.title')}
                  >
                    {t('settings.transmit.backup.saveAs')}
                  </button>
                  <input
                    ref={backupFileRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={onRestoreBackup}
                  />
                  <button
                    type="button"
                    className="settings-linkbtn"
                    onClick={() => backupFileRef.current?.click()}
                    title={t('settings.transmit.restore.title')}
                  >
                    {t('settings.transmit.restore.action')}
                  </button>
                </div>
                <span className="settings-hint">
                  <T k="settings.transmit.backup.hint" tags={{ b: <strong /> }} />
                </span>
                <span className="settings-hint">{t('settings.transmit.backup.appearance')}</span>
              </div>

                {/* Start over. Deliberately the LAST thing in this tab: an operator who arrives
                    here wanting a clean slate reads the backup affordance on the way past. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.configurations.reset.label')}</span>
                <div className="rig-share-row">
                  <button
                    type="button"
                    className="settings-linkbtn danger"
                    onClick={handleResetConfig}
                    title={t('settings.configurations.reset.title')}
                  >
                    {t('settings.configurations.reset.action')}
                  </button>
                </div>
                <span className="settings-hint">
                  <T k="settings.configurations.reset.hint" tags={{ b: <strong /> }} />
                </span>
              </div>
            </fieldset>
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
          <fieldset className="settings-section" id="settings-remote-access" {...fold('remote-access')}>
            <legend>{t('remote.settingsLegend')}</legend>
            {/* One card (the operator, 2026-10-02): the streaming switch first, with the beta line beside
                it ("access could be revoked at any time"), then where this station stands with the
                Remote service and its browsers (RemoteStation, with the old options under Advanced). */}
            <BetaNote />
            {/* REMOTE AS A STREAM (TX sign-off 2026-09-27, "Session permit"): an approved browser
                holding station control is shown this window and operates it; while one is
                attached, every transmission stops within five seconds of it going away, and
                seven of its picture freezing (the engine is the guard: engine/remote_stream.rs).
                OFF by default. Offered on Windows, where the station can capture its window,
                explained as unavailable elsewhere, and never on the Remote page: the key is
                withheld from Remote's settings projection, so no browser can switch it on. */}
            {IS_WINDOWS && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.remoteStream.label')}</span>
                  <button disabled={locked('remoteStream')} data-setting="remoteStream"
                    type="button"
                    role="switch"
                    aria-checked={form.remoteStream === true}
                    className={`toggle${form.remoteStream === true ? ' on' : ''}`}
                    onClick={() => updateBool('remoteStream', form.remoteStream !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {setAtStation('remoteStream')}
                <span className="settings-hint">{t('settings.remoteStream.hint')}</span>
                {/* What the capture needs from this PC, as far as the code shows it: a minimized
                    window gives no picture, and closing Nexus ends the capture. */}
                <span className="settings-hint">{t('settings.remoteStream.display')}</span>
              </div>
            )}
            {/* Operator decision: the stream's lower-bandwidth mode through the TURN relay. OFF by
                default; only a relayed path's picture bit rate changes (tempo_stream picture.rs
                Bound::on), never receive audio, a direct path or the shack's network. Not
                station-only (no data-setting): it neither transmits, guards a transmission nor
                names a credential address, so a save from afar may set it like any such setting. */}
            {IS_WINDOWS && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.remoteRelayLighter.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.remoteRelayLighter === true}
                    className={`toggle${form.remoteRelayLighter === true ? ' on' : ''}`}
                    onClick={() => updateBool('remoteRelayLighter', form.remoteRelayLighter !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.remoteRelayLighter.hint')}</span>
              </div>
            )}
            {!IS_WINDOWS && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.remoteStream.label')}</span>
                <span className="settings-hint">{t('settings.remoteStream.unavailable')}</span>
              </div>
            )}
            {/* A computer driving a station: this station's Remote and its network listener are the
                station's, set up on its own screen, and every read of them from here is refused. One
                line says so, in place of a card that could only say the read failed. */}
            {drivesAnotherStation() ? (
              <div className="settings-field">
                <span className="settings-hint">{t('settings.remote.atStation')}</span>
              </div>
            ) : (
              <>
                <RemoteStation />
                {/* Remote over this network (the operator, 2026-10-04): this station's own listener, for Nexus on
                    another computer on the same network with no internet. Windows only, as the stream it
                    serves is; never on the Remote page, and every press on it is the shack's own. */}
                {IS_WINDOWS && <LanStation />}
                {!IS_WINDOWS && (
                  <div className="settings-field">
                    <span className="settings-label">{t('remote.lan.switch')}</span>
                    <span className="settings-hint">{t('remote.lan.unavailable')}</span>
                  </div>
                )}
              </>
            )}
            {/* The other end: this PC operating a station, through the one Connect to my station…
                entry, which finds it on this network first and otherwise reaches it over the
                internet. Last in the card, after this station's own Remote, which the operator
                ordered first. Windows only, where the webview is the Chromium the page is tested
                on; elsewhere the note says to use a browser. Never on the Remote page. */}
            {IS_WINDOWS && <ConnectEntry />}
            {!IS_WINDOWS && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.connectStation.label')}</span>
                <span className="settings-hint">{t('settings.remoteStations.unavailable')}</span>
              </div>
            )}
          </fieldset>
          )}

          {/* ---- Rig control ---- */}
          {tab === 'radio' && (
          <>
          {/* Setup health (Test CAT, Prove TX) and the wizard's re-entry: in the status column from
              lg, here below it (StatusSlot draws them once, either way, with the same handlers). */}
          <StatusSlot>
          <SetupHealth
            radio={radio}
            catResult={catResult}
            onProveTx={onProveTx}
            // In-panel navigation: the strip is already on the Radio tab, so this only has to
            // scroll and expand — the same mechanism a deep link from elsewhere in the app uses.
            onGoTo={(section) => setOpenTarget(section)}
          />
          {/* The wizard re-entry, ON THE RADIO TAB — its only home used to be a text link
              buried in a hint on the Appearance tab (operator, 2026-08-09: "there is no
              features tab"), which is not where anyone looks to redo setup. The Appearance
              link stays for the profile-chip context; this button is the discoverable one. */}
          {onRerunWizard && (
            <div className="settings-field">
              <button type="button" className="settings-linkbtn" onClick={onRerunWizard}>
                Re-run setup wizard…
              </button>
              <span className="settings-hint">
                The guided setup — detect the radio, test CAT, pair audio. It edits in place;
                nothing is lost by re-running it.
              </span>
            </div>
          )}
          </StatusSlot>
          {/* Dual-radio roster (P2). Always shown — the "+ Add radio" button is the discovery
              affordance a single-radio operator sees; the per-radio list + band coverage only
              matter once there's a 2nd radio. */}
          <fieldset className="settings-section" id="settings-radios" {...fold('radios')}>
            <legend>{t('settings.radios.legend')}</legend>
            {editingRadioId != null && editingRadioId !== form.activeRadio && (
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
            )}
            <div className="radios-manager">
              {(form.radios ?? []).map((r) => {
                const isActive = r.id === form.activeRadio
                const isEditing = r.id === editingRadioId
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
                      {isEditing && !isActive && (
                        <span
                          className="radio-editing-badge"
                          title={t('settings.radios.editing.title')}
                        >
                          {t('settings.radios.editing.badge')}
                        </span>
                      )}
                      {!isEditing && (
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
                    {multi && (
                      <div className="radio-band-coverage">
                        <span className="settings-hint">
                          {t('settings.radios.bands.hint')}
                        </span>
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
              <span className="settings-hint">
                {(form.radios?.length ?? 1) > 1
                  ? t('settings.radios.hint.multi', {
                      name:
                        form.radios?.find((r) => r.id === editingRadioId)?.name ??
                        t('settings.radios.selectedRadio'),
                    })
                  : t('settings.radios.hint.single')}
              </span>
            </div>
            {(form.radios?.length ?? 1) > 1 && (
              <div className="routing-rules">
                <span className="settings-hint">
                  <T k="settings.routing.intro" tags={{ b: <strong /> }} />
                </span>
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
            )}
            {(form.radios?.length ?? 1) > 1 && (
              <label className="settings-field settings-simul-radios">
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.simultaneousRadios}
                    onChange={(e) => updateBool('simultaneousRadios', e.target.checked)}
                    aria-label={t('settings.radios.simultaneous.aria')}
                  />
                  <span className="settings-hint">
                    <T k="settings.radios.simultaneous.hint" tags={{ b: <strong /> }} />
                  </span>
                </span>
              </label>
            )}
          </fieldset>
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
          <fieldset className="settings-section" id="settings-profiles" {...fold('profiles')}>
            <legend>{t('settings.profiles.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.profiles.list.hint')}</span>
              </label>

              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.profiles.save.hint')}</span>
              </label>
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-rig-control" {...fold('rig-control')}>
            <legend>{t('settings.rigControl.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.rigControl.ptt.hint')}</span>
                {/* A radio Hamlib cannot key over CAT, as you look and whatever the method: the
                    setup wizard's sentence under its keying choice. Not over OmniRig (its own rig
                    file keys the radio) or the Icom network connection, as checkRigForm's
                    save-time warning is not. */}
                {form.rigConn !== 'omnirig' && form.rigConn !== 'icomlan' &&
                  NO_CAT_PTT_TRANSCEIVERS.includes(form.rigModel) && (
                    <span className="settings-hint">{t('settings.rigControl.ptt.noCatPtt')}</span>
                  )}
              </label>

              {/* #381: which input a CAT key-down selects. Offered where Rust's `cat_ptt_mode` can
                  honour it — CAT PTT, not OmniRig (its own rig file keys the radio), a radio whose
                  Hamlib driver has a working mic/data PTT — and hidden everywhere else, where the
                  radio keys as it always has whatever is stored. */}
              {form.pttMethod === 'cat' && form.rigConn !== 'omnirig' && pttMicDataModels.includes(form.rigModel) && (
                <label className="settings-field">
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
                  <span className="settings-hint">
                    <T k="settings.rigControl.txAudio.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>
              )}

              {(form.pttMethod === 'rts' || form.pttMethod === 'dtr') && (
                <label className="settings-field">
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
                  <span className="settings-hint">
                    <T k="settings.rigControl.pttPort.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>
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
                {thisRadio()}
                <span className="settings-hint">
                  <T k="settings.rigControl.catRts.hint" tags={{ b: <strong /> }} />
                </span>
              </label>

              <div className="settings-field">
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
                    {detected.map((r, i) => (
                      <li className="rig-detect" key={`${r.portName}-${i}`}>
                        <div className="rig-detect-main">
                          <span className="rig-detect-name">
                            {r.interfaceName ??
                              r.suggestedModelName ??
                              (r.product || t('settings.rigControl.detect.unknownRadio'))}
                          </span>
                          <span className="rig-detect-meta">
                            {r.portName} · {r.chip}
                            {/* Dual-UART Icoms (IC-7610/9700) show up as TWO rows that both
                                say the rig's name — the A/B tag is the only tie-breaker. */}
                            {r.civSide === true
                              ? t('settings.rigControl.detect.civ.isCiv')
                              : r.civSide === false
                                ? t('settings.rigControl.detect.civ.notCiv')
                                : ''}
                            {/* The suggestion is a device NAME (that is what gets stored);
                                show its human label so the Linux row reads
                                "USB AUDIO CODEC", not "plughw:CARD=CODEC,DEV=0". */}
                            {r.suggestedAudio
                              ? ` · ${audioLabels.input[r.suggestedAudio] ?? r.suggestedAudio}`
                              : ''}
                          </span>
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
                          {!r.suggestedModel && !r.interfaceName && (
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
                        <button type="button" className="settings-save" onClick={() => applyDetectedRig(r)}>
                          {t('settings.rigControl.detect.use')}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <span className="settings-hint">{t('settings.rigControl.detect.hint')}</span>
              </div>

              {/* No model to pick on TCI: the SDR program drives whatever radio it runs, and the
                  radio keeps TCI's own number (`selectConn`), which no entry here could show. */}
              {form.rigConn !== 'tci' && (
              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.rigControl.rigModel.hint')}</span>
              </label>
              )}

              <label className="settings-field">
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
                <span className="settings-hint">
                  <T k="settings.rigControl.conn.hint" tags={{ b: <strong /> }} />
                </span>
                {netRigctlPort !== null && (
                  <span className="settings-hint" role="status">
                    {t('settings.radio.check.netRigctlPort', { port: netRigctlPort })}
                  </span>
                )}
                <span className="settings-hint">
                  <T
                    k="settings.rigControl.conn.omnirig.hint"
                    tags={{ b: <strong />, em: <em /> }}
                    vals={{
                      availability: omnirigChoiceFor(IS_WINDOWS).disabled
                        ? t('settings.rigControl.conn.omnirig.unavailable.why')
                        : t('settings.rigControl.conn.omnirig.install'),
                    }}
                  />
                </span>
              </label>

              {form.rigConn === 'omnirig' && (
                <label className="settings-field">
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
                  <span className="settings-hint">{t('settings.rigControl.omnirig.hint')}</span>
                </label>
              )}

              {form.rigConn === 'icomlan' && (
                <>
                  <span className="settings-hint">
                    <T k="settings.rigControl.icomLan.hint" tags={{ b: <strong /> }} />
                  </span>
                  <label className="settings-field">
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
                    <span className="settings-hint">
                      <T k="settings.rigControl.icomLan.host.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.rigControl.icomLan.user.hint')}</span>
                  </label>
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
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.rigControl.icomLan.port.hint')}</span>
                  </label>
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
                  <label className="settings-field">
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
                    <span className="settings-hint">
                      <T k="settings.rigControl.tci.port.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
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
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.rigControl.tci.trx.hint')}</span>
                  </label>
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.rigControl.tci.dialect.hint')}</span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.tci.audio.label')}</span>
                    <span className="settings-input-row">
                      <input
                        type="checkbox"
                        checked={form.tciAudio ?? true}
                        onChange={(e) => updateBool('tciAudio', e.target.checked)}
                      />
                    </span>
                    <span className="settings-hint">{t('settings.rigControl.tci.audio.hint')}</span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.tci.pan.label')}</span>
                    <span className="settings-input-row">
                      <input
                        type="checkbox"
                        checked={form.tciPan ?? false}
                        onChange={(e) => updateBool('tciPan', e.target.checked)}
                      />
                    </span>
                    <span className="settings-hint">{t('settings.rigControl.tci.pan.hint')}</span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rigControl.tci.spots.label')}</span>
                    <span className="settings-input-row">
                      <input
                        type="checkbox"
                        checked={form.tciSpots ?? false}
                        onChange={(e) => updateBool('tciSpots', e.target.checked)}
                      />
                    </span>
                    <span className="settings-hint">{t('settings.rigControl.tci.spots.hint')}</span>
                  </label>
                </>
              )}

              {form.rigConn === 'network' && (
                <label className="settings-field">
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
                  <span className="settings-hint">{t('settings.rigControl.netAddr.hint')}</span>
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
                  <span className="settings-hint">
                    <T k="settings.rigControl.netAddr.sdrPorts" tags={{ b: <strong />, em: <em /> }} />
                  </span>
                </label>
              )}

              {/* Serial Port + Baud belong to whoever OPENS the port. With Network that is
                  rigctld over TCP; with OmniRig it is OmniRig itself, which owns the rig type,
                  the port and the baud — so asking for them here would be asking the operator
                  to configure the same radio twice and get it wrong once. TCI has no serial port:
                  the SDR program is reached over its own network server. */}
              {form.rigConn !== 'network' && form.rigConn !== 'omnirig' && form.rigConn !== 'icomlan' && form.rigConn !== 'tci' && (
                <>
              <label className="settings-field">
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
                <span className="settings-hint">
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
                </span>
              </label>

              <label className="settings-field">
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
                <span className="settings-hint">
                  <T k="settings.rigControl.baud.hint" tags={{ em: <em /> }} />
                </span>
              </label>
                </>
              )}

              {/* ⭐ THE RIG'S RATED OUTPUT — full scale for the Phone cockpit's analog PO arc.
                  PER-RADIO, which is why it sits in the rig form rather than with the power
                  CAPS in Transmit limits: a station with a QRP set and a 100 W rig has two
                  different meters, and one station-wide number would be wrong for one of them
                  on every radio switch. It is also a different KIND of number from the cap —
                  the cap is a fraction of this — so pairing them would invite reading one as
                  the other. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.rigControl.ratedWatts.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={1}
                  max={2000}
                  step={1}
                  inputMode="numeric"
                  value={String(form.ratedWatts ?? 100)}
                  onChange={(e) => {
                    updateNum('ratedWatts', Number(e.target.value))
                    // Typed by the operator, so a rating of 100 W counts as entered too.
                    setForm((prev) => (prev ? { ...prev, ratedWattsTyped: true } : prev))
                  }}
                />
                <span className="settings-hint">{t('settings.rigControl.ratedWatts.hint')}</span>
              </label>

              <div className="settings-field">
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
                <span className="settings-hint">{t('settings.rigControl.split.hint')}</span>
              </div>

              {/* `splitDetectEnabled` shipped in 1.9.1 as "new in Settings" with no control at
                  all, so only an edited settings.json could turn it on. Station-wide, beside
                  Split operation because both are about the radio's split. Read-only from a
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
                {thisRadio()}
              </div>

              {/* "Read the sub receiver" (operator ruling 2026-12-01, default On request only).
                  Station-wide, and also on the SUB row itself. It only turns Sub reads down,
                  so it is not a station-only setting: an unknown value loads as On request only
                  on the station's side. */}
              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.rigControl.subRead.hint')}</span>
              </label>

              <label className="settings-field">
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
                <span className="settings-hint">{t('settings.rigControl.wheel.hint')}</span>
              </label>
            </div>
            <SettingsGroup
              id="rig-advanced"
              title={t('settings.rigControl.advanced.title')}
              defaultOpen={false}
            >
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.rigControl.rigctldPort.label')}
                </span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  value={String(form.rigctldPort)}
                  placeholder="4534"
                  onChange={(e) => update('rigctldPort', e.target.value)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.rigControl.rigctldPort.hint')}</span>
              </label>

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
                  <label className="settings-field">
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
                    <span className="settings-hint">
                      {civBlocked === 'network' ? (
                        'Not available on a network connection: the CI-V engine speaks to the radio over its serial port, and a LAN-connected radio has none for Nexus to open. Connect this radio by USB to use it.'
                      ) : civBlocked === 'omnirig' ? (
                        'Not available through OmniRig: OmniRig holds the COM port, so Nexus cannot open it to speak CI-V.'
                      ) : civBlocked === 'icomlan' ? (
                        t('settings.rigControl.icomNative.icomlan')
                      ) : (
                        <T k="settings.rigControl.icomNative.hint" tags={{ b: <strong /> }} />
                      )}
                    </span>
                  </label>
                )}

              {/* #528: the radio's CI-V address, for a radio whose address was changed on its menu
                  (it answers on nothing else). Blank is the model's own. Offered where Nexus's
                  CI-V daemon or rigctld opens the radio's CI-V (`civAddrFieldShown`); a value that
                  is not an address refuses the Save (`checkRigForm`). */}
              {civAddrFieldShown(form.rigModel, form.rigConn) && (
                <label className="settings-field">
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
                  <span className="settings-hint">{t('settings.rigControl.civAddr.hint')}</span>
                </label>
              )}

              {/* WHICH Icom data mode. Only for the radios that have more than one (see
                  dataModePickerShown), and only through Nexus's own CI-V engine (the native
                  switch, or the Icom network connection, which always uses it): Hamlib's PKT
                  modes always select D1, so offering the choice on that path would be a control
                  that does nothing. */}
              {dataModePickerShown(form.rigModel) && (
                <label className="settings-field">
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
                </label>
              )}

              {/* #417: WHICH WATERFALL this radio draws where Nexus streams the Icom's own scope —
                  the radio's scope (the default, as every release has) or the sound card's audio
                  waterfall, finer close in. Per radio. Offered where the CI-V engine can stream a
                  scope (the native switch's scope radios, or the Icom network connection), and
                  disabled with the reason when the native switch is off: on Hamlib the waterfall is
                  already the audio one. Read as Rust reads it (`native_scope_is_audio`). */}
              {(NATIVE_CIV_MODELS.includes(form.rigModel) || form.rigConn === 'icomlan') && (
                <label className="settings-field">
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
                  <span className="settings-hint">
                    {civAppliesDataMode
                      ? t('settings.rigControl.waterfallSource.hint')
                      : t('settings.rigControl.waterfallSource.needsNative')}
                  </span>
                </label>
              )}

              {/* SmartSDR-only streams, gated on the MODEL NUMBER — never on the model's name.
                  A name-sniff for "flex" also matched the PowerSDR entry, offering an ANAN/HL2
                  operator a SmartSDR VITA-49 stream that radio cannot serve. `native_spectrum_kind`
                  in Rust has always gated on 2036|23005; this is the UI catching up. */}
              {((form.rigConn === 'network' &&
                ([2036, 23005].includes(form.rigModel) || (form.flexRadioIp ?? '').trim() !== '')) ||
                flexPanNeedsNetwork) && (
                  <label className="settings-field">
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
                    <span className="settings-hint">
                      <T k="settings.rigControl.flexPan.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                )}

              {/* The FT-710's own RF panadapter, per radio. Model-gated: 1049 is the only rig
                  whose bridge this speaks, and offering it on anything else would be an invitation
                  to a setting that cannot work. The hint names the TWO preconditions, because a
                  silent scope has exactly two causes and one of them is not on the radio. */}
              {form.rigModel === 1049 && (
                <label className="settings-field">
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
                  <span className="settings-hint">
                    <T k="settings.rigControl.yaesuScope.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>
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
                  <label className="settings-field">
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
                    <span className="settings-hint">
                      <T k="settings.rigControl.flexSpots.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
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
                  <div className="settings-field" data-testid="scope-rate">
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
                    <span className="settings-hint">{t('settings.rigControl.scopeRate.idle')}</span>
                  </div>
                )}

              {(form.rigModel === 2036 || form.rigModel === 23005) && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.rigControl.flexIp.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.flexRadioIp}
                    onChange={(e) => update('flexRadioIp', e.target.value)}
                    autoComplete="off"
                  />
                  <span className="settings-hint">
                    <T k="settings.rigControl.flexIp.hint" tags={{ em: <em /> }} />
                  </span>
                </label>
              )}

              {/* The CAT-broker toggle/port/PTT that lived here moved into the "Share this
                  radio with other programs" block below (#53) — ONE share affordance. The
                  port stays editable here for the rare collision, nothing else. */}
              {form.catBroker && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.rigControl.sharingPort.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="numeric"
                    value={String(form.catBrokerPort)}
                    placeholder="4532"
                    onChange={(e) => update('catBrokerPort', e.target.value)}
                    autoComplete="off"
                  />
                  <span className="settings-hint">
                    {t('settings.rigControl.sharingPort.hint')}
                  </span>
                </label>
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
                {thisRadio()}
                <span className="settings-hint">
                  {t('settings.rigControl.pttLineState.hint')}
                </span>
              </label>
            </SettingsGroup>
            <div className="settings-cat-test">
              <button
                type="button"
                className="settings-testcat"
                onClick={handleTestCat}
                disabled={catTesting}
                title={t('settings.rigControl.testCat.title')}
              >
                {catTesting
                  ? t('settings.rigControl.testCat.testing')
                  : t('settings.rigControl.testCat.action')}
              </button>
              {(() => {
                if (autoTestSecs != null)
                  return (
                    <span className="cat-result na" role="status">
                      {t('settings.cat.autoTest.busy', { seconds: autoTestSecs })}
                    </span>
                  )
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
          </fieldset>

          {/* AUDIO SITS HERE, DIRECTLY UNDER THE CAT ROWS, AND THAT PLACEMENT IS THE POINT.
              Picking the COM port and picking the sound card are not two topics — on a
              single-cable interface (Digirig, IC-705, FT-891) they are the same cable, set in
              the same minute. They used to be 1,129 lines and six fieldsets apart, with the
              satellite and rotator stack wedged between them, so an operator setting up a rig
              had to scroll past hardware they may not own to finish the job they started.
              Every established program in the hobby puts Radio and Audio adjacent (WSJT-X's
              Radio/Audio tabs, fldigi's Rig Control/Soundcard siblings) — an operator arriving
              from one of them expects it. Keep them together. */}
          {(form.radios?.length ?? 1) > 1 && (
            <div className="radio-config-banner">
              <T
                k="settings.audio.multiRadio.note"
                tags={{ b: <strong /> }}
                vals={{
                  radio:
                    form.radios?.find((r) => r.id === editingRadioId)?.name ??
                    t('settings.audio.multiRadio.selectedRadio'),
                }}
              />
            </div>
          )}
          <fieldset className="settings-section" id="settings-audio" {...fold('audio')} {...cards('audio')}>
            <legend>{t('settings.audio.legend')}</legend>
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
                        <button type="button" className="settings-linkbtn" onClick={() => setOpenTarget('rig-control')} />
                      ),
                    }}
                  />
                </p>
              )}
              <label className="settings-field" data-not-in-use={tciAudioOn || undefined}>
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
                <span className="settings-hint">{t('settings.audio.input.hint')}</span>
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
                            onClick={() => setOpenTarget('rig-advanced')}
                          />
                        ),
                      }}
                    />
                  </span>
                )}
              </label>

              <label className="settings-field" data-not-in-use={tciAudioOn || undefined}>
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
                <span className="settings-hint">{t('settings.audio.output.hint')}</span>
              </label>

              <div className="settings-field settings-audio-scope">
                <span className="settings-label">{t('settings.audio.spectrum.label')}</span>
                <MiniSpectrum height={84} idleHint={t('settings.audio.spectrum.idle')} />
                <span className="settings-hint">{t('settings.audio.spectrum.hint')}</span>
              </div>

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

              {/* The receive level: in the status column from lg, here below it. */}
              <StatusSlot>
              <div className="settings-field">
                <span className="settings-label">
                  {t('settings.audio.rxLevel.label')}{' '}
                  {/* Live 100 ms poll (lock-free backend) — setting a gain against a needle
                      that answered 0.5–0.8 s late made level-setting guesswork. */}
                  <span className="settings-value"><LiveRxLevelDb /></span>
                </span>
                <LiveLevelMeter label={t('settings.audio.rxLevel.meter')} variant="full" />
                <span className="settings-hint">{t('settings.audio.rxLevel.hint')}</span>
                {radio?.audioError && (
                  <span className="cat-result fail" role="alert">✗ {radio.audioError}</span>
                )}
              </div>
              </StatusSlot>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.audio.rxGain.label')}{' '}
                  <span className="settings-value">×{(form.rxGain ?? 1).toFixed(1)}</span>
                </span>
                <input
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
                <span className="settings-hint">
                  {editingOtherRadio ? otherRadioLevelHint : t('settings.audio.rxGain.hint')}
                </span>
              </label>
            </div>
            {/* The computer's microphone for Phone: per radio, off by default. With it on, Phone's
                PTT sends this computer's microphone to the radio by its transmit audio route
                (crates/tempo-app/src/engine/pc_mic.rs); off, PTT keys the radio's own microphone. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.audio.pcMic.title')}</span>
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
              {/* From a computer driving the station all three are the station's, shown read-only
                  whatever the switch says. */}
              {(form.pcMic || stationOnly('pcMic')) && (
                <>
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
                        to transmit the USB/rear audio this microphone arrives on (engine/pc_mic.rs). */}
                    <span className="settings-hint">{t('settings.audio.pcMic.radioInput')}</span>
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
                </>
              )}
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-headphone-monitor" {...fold('headphone-monitor')}>
            <legend>{t('settings.headphoneMonitor.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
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
                  <span className="settings-hint">
                    {t('settings.headphoneMonitor.enable.hint')}
                  </span>
                </span>
              </label>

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

              <label className="settings-field">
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
                <span className="settings-hint">
                  {t('settings.headphoneMonitor.level.hint')}
                </span>
              </label>
            </div>
          </fieldset>

          {/* ---- Scope source: the radio's own panadapter, or an SDRplay receiver through
              SDRconnect. The station's, not a radio's: the SDR follows whichever radio is in use.
              Receive only — nothing here reaches the transmitter or the rig's CAT. ---- */}
          <fieldset className="settings-section" id="settings-scope-source" {...fold('scope-source')}>
            <legend>{t('settings.scopeSource.legend')}</legend>
            <p className="settings-note">{t('settings.scopeSource.note')}</p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.scopeSource.source.label')}</span>
                <select
                  className="settings-input"
                  value={scopeFromSdrconnect ? 'sdrconnect' : 'radio'}
                  onChange={(e) => update('scopeSource', e.target.value)}
                >
                  <option value="radio">{t('settings.scopeSource.source.radio')}</option>
                  <option value="sdrconnect">{t('settings.scopeSource.source.sdrconnect')}</option>
                </select>
                <span className="settings-hint">{t('settings.scopeSource.source.hint')}</span>
                {thisRadio()}
              </label>
              {scopeFromSdrconnect && (
                <>
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.scopeSource.host.hint')}</span>
                  </label>
                  <label className="settings-field">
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
                    <span className="settings-hint">{t('settings.scopeSource.port.hint')}</span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.scopeSource.follow.label')}</span>
                    <select
                      className="settings-input"
                      value={(form.sdrconnectFollow ?? '').trim().toLowerCase() === 'scroll' ? 'scroll' : 'centre'}
                      onChange={(e) => update('sdrconnectFollow', e.target.value)}
                    >
                      <option value="centre">{t('settings.scopeSource.follow.centre')}</option>
                      <option value="scroll">{t('settings.scopeSource.follow.scroll')}</option>
                    </select>
                    <span className="settings-hint">{t('settings.scopeSource.follow.hint')}</span>
                  </label>
                  {/* Across the whole row: the one line here about the operator's hardware. */}
                  <p className="settings-note" data-sdrconnect-rf-safety>
                    {t('settings.scopeSource.rfSafety')}
                  </p>
                </>
              )}
            </div>
          </fieldset>

          </>
          )}

          {/* ---- Satellites (the 2026-10 regroup: its own tab) ---- */}
          {tab === 'satellites' && (
          <>
          {/* ---- Satellite Doppler + rotator manners (Phase 1 sat station) ---- */}
          <fieldset className="settings-section" id="settings-satellite-doppler" {...fold('satellite-doppler')}>
            <legend>{t('settings.satelliteDoppler.legend')}</legend>
            <p className="settings-note">{t('settings.satelliteDoppler.note')}</p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.enable.label')}
                </span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!form.satDopplerOff}
                    onChange={(e) => updateBool('satDopplerOff', !e.target.checked)}
                    aria-label={t('settings.satelliteDoppler.enable.aria')}
                  />
                  <span className="settings-hint">
                    {t('settings.satelliteDoppler.enable.hint')}
                  </span>
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.vfoMap.label')}
                </span>
                {/* DISABLED while the panel is editing a radio that is not the
                    operating one: the mapping is a flat (station-level) field
                    whose pick is a LIVE write confirming the uplink for the
                    OPERATING radio (the backend resolves it at write time) —
                    in the per-radio Edit flow that would confirm the active
                    rig while the panel shows another radio's card. A control
                    that consents a radio the operator is not looking at,
                    under a hint naming the wrong one, is how a wrong-uplink
                    consent gets minted — refuse with the reason instead.
                    The guard keys on the LIVE activeRadioId prop — the same
                    live state the verb resolves against — never the form
                    snapshot's activeRadio, which goes stale while the panel
                    sits open and would disable the select for the very radio
                    the operator is operating (round 4). */}
                <select
                  className="settings-input"
                  value={form.satVfoMap ?? 'off'}
                  disabled={editingRadioId != null && editingRadioId !== (activeRadioId ?? form.activeRadio)}
                  title={
                    editingRadioId != null && editingRadioId !== (activeRadioId ?? form.activeRadio)
                      ? t('settings.satelliteDoppler.vfoMap.otherRadio', {
                          name:
                            form.radios?.find((r) => r.id === editingRadioId)?.name ??
                            t('settings.radios.anotherRadio'),
                        })
                      : undefined
                  }
                  onChange={(e) => setSatVfoMap(e.target.value as NonNullable<Settings['satVfoMap']>)}
                  aria-label={t('settings.satelliteDoppler.vfoMap.aria')}
                >
                  {SAT_VFO_MAPS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">
                  <T k="settings.satelliteDoppler.vfoMap.hint" tags={{ b: <strong /> }} />
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.minShift.label')}
                </span>
                <input
                  className="settings-input"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={form.satMinShiftHz ?? 20}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (!Number.isNaN(n)) updateNum('satMinShiftHz', n)
                  }}
                  aria-label={t('settings.satelliteDoppler.minShift.aria')}
                />
                <span className="settings-hint">
                  {t('settings.satelliteDoppler.minShift.hint')}
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.interval.label')}
                </span>
                <input
                  className="settings-input"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={form.satUpdateMs ?? 1000}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (!Number.isNaN(n)) updateNum('satUpdateMs', n)
                  }}
                  aria-label={t('settings.satelliteDoppler.interval.aria')}
                />
                <span className="settings-hint">
                  {t('settings.satelliteDoppler.interval.hint')}
                </span>
              </label>

              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.satelliteDoppler.passSounds.label')}
                </span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!form.satPassAlertSoundOff}
                    onChange={(e) => updateBool('satPassAlertSoundOff', !e.target.checked)}
                    aria-label={t('settings.satelliteDoppler.passSounds.aria')}
                  />
                  <span className="settings-hint">
                    {t('settings.satelliteDoppler.passSounds.hint')}
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {/* ---- Orbital elements (the TLE currency pipeline's operator surface;
                  cloned from the FCC callsign→state fieldset) ---- */}
          <fieldset className="settings-section" id="settings-orbital-elements" {...fold('orbital-elements')}>
            <legend>{t('settings.orbitalElements.legend')}</legend>
            <div className="settings-field">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={tleFetching}
                  onClick={() => {
                    setTleFetching(true)
                    fetchTlesNow()
                      .then((st) => {
                        // A failed ATTEMPT resolves too — the composer turns
                        // the typed outcome into the one operator-voiced
                        // result (raw error stays tooltip material).
                        setTleStatus(st)
                        const m = tleRefreshMessage(st)
                        pushToast(m.text, m.kind, m.kind === 'success' ? 5000 : 8000)
                      })
                      .catch((e) =>
                        // Only "couldn't attempt at all" rejects (a refresh
                        // already in flight) — already operator words.
                        pushToast(`${e instanceof Error ? e.message : e}`, 'error'),
                      )
                      .finally(() => setTleFetching(false))
                  }}
                >
                  {tleFetching
                    ? t('settings.orbitalElements.update.busy')
                    : t('settings.orbitalElements.update.action')}
                </button>
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={tleImporting}
                  onClick={() => tleFileRef.current?.click()}
                  title={t('settings.orbitalElements.import.title')}
                >
                  {tleImporting
                    ? t('settings.orbitalElements.import.busy')
                    : t('settings.orbitalElements.import.action')}
                </button>
                <input
                  ref={tleFileRef}
                  type="file"
                  accept=".txt,.tle"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (!f) return
                    setTleImporting(true)
                    f.text()
                      .then((text) => importTles(text))
                      .then((st) => {
                        setTleStatus(st)
                        pushToast(
                          t('settings.orbitalElements.import.ok', {
                            imported: st.importedCount,
                            total: st.count,
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((err) =>
                        pushToast(
                          t('settings.orbitalElements.import.failed', {
                            error: `${err instanceof Error ? err.message : err}`,
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setTleImporting(false))
                  }}
                />
                {/* The birds the ceiling holds back, and the ones drifting
                    toward it, ride the line that is ALWAYS here — not the
                    "Last refresh" line below, which renders only while a
                    refresh has failed. A count an operator can read only
                    during an error is not a count. */}
                <span className="settings-hint">
                  {tleStatus && tleStatus.count > 0
                    ? // A LIST of independent chips, not a sentence — the shape
                      // `elementBandSummary` already uses, so its parts drop straight in.
                      // `source` is the backend's one-word provenance and stays a token.
                      [
                        t('settings.orbitalElements.status.birds', { count: tleStatus.count }),
                        ...elementBandParts(tleStatus),
                        tleStatus.fetchedAt > 0
                          ? t('settings.orbitalElements.status.fetched', {
                              date: new Date(tleStatus.fetchedAt * 1000)
                                .toISOString()
                                .slice(0, 10),
                            })
                          : t('settings.orbitalElements.status.neverFetched'),
                        tleStatus.source,
                        ...(tleStatus.importedCount > 0
                          ? [
                              t('settings.orbitalElements.status.imported', {
                                count: tleStatus.importedCount,
                              }),
                            ]
                          : []),
                      ].join(' · ')
                    : t('settings.orbitalElements.status.empty')}
                </span>
              </div>
              <span className="settings-hint">{t('settings.orbitalElements.hint')}</span>
              {tleStatus?.lastError && (
                // Operator words in the line, the raw error in the tooltip —
                // during the pre-launch window the mirror 404s by design,
                // and "HTTP 404" is not a thing to hand an operator.
                <span className="settings-hint" title={tleRefreshMessage(tleStatus).raw}>
                  {t('settings.orbitalElements.lastRefresh', {
                    detail: tleRefreshMessage(tleStatus).text,
                  })}
                </span>
              )}
            </div>
          </fieldset>
          </>
          )}

          {tab === 'radio' && (
          <>
          <fieldset className="settings-section" id="settings-rotator" {...fold('rotator')}>
            <legend>{t('settings.rotator.legend')}</legend>
            <p className="settings-note">{t('settings.rotator.note')}</p>
            <div className="settings-grid">
              {/* THE MODEL AND ITS PORT LIVE HERE NOW. They were inside Rig &amp; CAT, which
                  meant the one affordance the app has for a silent rotator — the cockpit's
                  "Rotator not answering" chip, whose whole job is the model/port — deep-linked
                  to a section that contained neither, and a Settings search for "rotator"
                  landed on the pointing manners alone (rotor review 2026-08-18, findings
                  26/32/42/50). The registry says where a setting lives; this is where the
                  registry always said the rotator lived. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.rotator.model.label')}</span>
                {(() => {
                  const model = form.rotatorModel ?? 0
                  const curated = new Set(['0', ...ROTATOR_MODELS.map((r) => String(r.model))])
                  const modelStr = String(model)
                  const isOther = rotOther || !curated.has(modelStr)
                  return (
                    <>
                      <select
                        className="settings-input"
                        value={isOther ? 'other' : modelStr}
                        onChange={(e) => {
                          const v = e.target.value
                          if (v === 'other') {
                            setRotOther(true)
                            setRotCustom(model > 0 ? String(model) : '')
                          } else {
                            setRotOther(false)
                            selectRotator(Number(v))
                          }
                        }}
                        aria-label={t('settings.rotator.model.label')}
                      >
                        <option value="0">{t('settings.rotator.model.none')}</option>
                        {ROTATOR_MODELS.map((r) => (
                          <option key={r.model} value={r.model}>
                            {r.label}
                          </option>
                        ))}
                        <option value="other">{t('settings.rotator.model.other')}</option>
                      </select>
                      {isOther && (
                        <input
                          className="settings-input"
                          type="number"
                          min="1"
                          placeholder={t('settings.rotator.model.number.placeholder')}
                          // Falls back to the CONFIGURED model rather than staying blank: the
                          // box is local state seeded only when the operator picks "Other" by
                          // hand, so re-opening Settings — or switching radios — used to render
                          // an empty field over a perfectly good saved model number.
                          value={rotCustom || (model > 0 ? String(model) : '')}
                          onChange={(e) => {
                            setRotCustom(e.target.value)
                            const n = Number(e.target.value)
                            // Only ever commit a REAL model; an incomplete
                            // entry leaves the last valid value in the form.
                            if (Number.isInteger(n) && n > 0) selectRotator(n)
                          }}
                          aria-label={t('settings.rotator.model.number.aria')}
                        />
                      )}
                    </>
                  )
                })()}
                <span className="settings-hint">{t('settings.rotator.model.hint')}</span>
              </div>

              {(form.rotatorModel ?? 0) > 1 && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.rotator.port.label')}</span>
                  <div className="settings-inline-pair">
                    <input
                      className="settings-input"
                      type="text"
                      value={form.rotatorPort ?? ''}
                      placeholder={
                        (form.rotatorModel ?? 0) === PSTROTATOR.model ? PSTROTATOR.address : undefined
                      }
                      onChange={(e) => update('rotatorPort', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label={t('settings.rotator.port.aria')}
                    />
                    <input
                      className="settings-input"
                      type="number"
                      value={form.rotatorBaud ?? 9600}
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        if (!Number.isNaN(n)) updateNum('rotatorBaud', n)
                      }}
                      aria-label={t('settings.rotator.baud.aria')}
                      title={t('settings.rotator.baud.title')}
                    />
                  </div>
                  {/* The old hint here said "GS-232 default 9600" to EVERY model, which is how
                      a SPID owner (600 baud) was told the number that kills his rotator was
                      right. It now names THIS model's own declared rate, and says so loudly
                      when the saved value cannot work. */}
                  {(() => {
                    // PstRotatorAz has no line rate to match: its hint says where it listens,
                    // and where Nexus listens for its replies.
                    if ((form.rotatorModel ?? 0) === PSTROTATOR.model) {
                      return (
                        <span className="settings-hint">
                          {t('settings.rotator.port.hint.pstRotator', {
                            address: PSTROTATOR.address,
                            reply: PSTROTATOR.reply,
                          })}
                        </span>
                      )
                    }
                    const only = ROT_FIXED_BAUD.get(form.rotatorModel ?? 0)
                    const set = form.rotatorBaud ?? 9600
                    if (only === undefined) {
                      return (
                        <span className="settings-hint">{t('settings.rotator.baud.hint.any')}</span>
                      )
                    }
                    // ⚠️ THE RATES GO IN AS ALREADY-FORMATTED STRINGS. `toLocaleString()` on a
                    // baud rate is the defect the Rig & CAT baud picker has (a German install
                    // reads "9.600"), and it is NOT fixed here: passing the numbers would let
                    // `invariantNumber` render "9600" and change visible English, which this
                    // batch may not do. Both fix together, in their own change.
                    if (only === set) {
                      return (
                        <span className="settings-hint">
                          {t('settings.rotator.baud.hint.fixed', { rate: only.toLocaleString() })}
                        </span>
                      )
                    }
                    return (
                      <span className="settings-hint settings-warn">
                        <T
                          k="settings.rotator.baud.hint.wrong"
                          tags={{ b: <strong /> }}
                          vals={{ rate: only.toLocaleString(), set: set.toLocaleString() }}
                        />
                      </span>
                    )
                  })()}
                </div>
              )}

              <div className="settings-field">
                <span className="settings-label">{t('settings.rotator.external.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.rotatorHost}
                  placeholder={t('settings.rotator.external.placeholder')}
                  onChange={(e) => update('rotatorHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={t('settings.rotator.external.aria')}
                />
                <span className="settings-hint">{t('settings.rotator.external.hint')}</span>
              </div>

              <div className="settings-field">
                <span className="settings-label">{t('settings.rotator.park.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotParkAz ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotParkAz', n)
                    }}
                    aria-label={t('settings.rotator.park.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotParkEl ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotParkEl', n)
                    }}
                    aria-label={t('settings.rotator.park.el.aria')}
                  />
                </div>
                <span className="settings-hint">{t('settings.rotator.park.hint')}</span>
              </div>

              <div className="settings-field">
                <span className="settings-label">{t('settings.rotator.ready.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotReadyAz ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotReadyAz', n)
                    }}
                    aria-label={t('settings.rotator.ready.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotReadyEl ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotReadyEl', n)
                    }}
                    aria-label={t('settings.rotator.ready.el.aria')}
                  />
                </div>
                <span className="settings-hint">{t('settings.rotator.ready.hint')}</span>
              </div>

              <label className="settings-field">
                <span className="settings-label">{t('settings.rotator.postPass.label')}</span>
                <select
                  className="settings-input"
                  value={form.rotPostPass ?? 'stop'}
                  onChange={(e) => update('rotPostPass', e.target.value)}
                  aria-label={t('settings.rotator.postPass.aria')}
                >
                  {ROT_POST_PASS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.labelKey)}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.rotator.postPass.hint')}</span>
              </label>

              <div className="settings-field">
                <span className="settings-label">{t('settings.rotator.tolerance.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    min="0"
                    inputMode="decimal"
                    value={form.rotTolAzDeg ?? 2}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotTolAzDeg', n)
                    }}
                    aria-label={t('settings.rotator.tolerance.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    min="0"
                    inputMode="decimal"
                    value={form.rotTolElDeg ?? 2}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotTolElDeg', n)
                    }}
                    aria-label={t('settings.rotator.tolerance.el.aria')}
                  />
                </div>
                <span className="settings-hint">{t('settings.rotator.tolerance.hint')}</span>
              </div>

              <div className="settings-field">
                <span className="settings-label">{t('settings.rotator.calibration.label')}</span>
                <div className="settings-inline-pair">
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotCalAzDeg ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotCalAzDeg', n)
                    }}
                    aria-label={t('settings.rotator.calibration.az.aria')}
                  />
                  <input
                    className="settings-input"
                    type="number"
                    inputMode="decimal"
                    value={form.rotCalElDeg ?? 0}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n)) updateNum('rotCalElDeg', n)
                    }}
                    aria-label={t('settings.rotator.calibration.el.aria')}
                  />
                </div>
                <span className="settings-hint">{t('settings.rotator.calibration.hint')}</span>
              </div>

              <label className="settings-field">
                <span className="settings-label">{t('settings.rotator.flip.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.rotAllowFlip}
                    onChange={(e) => updateBool('rotAllowFlip', e.target.checked)}
                    aria-label={t('settings.rotator.flip.aria')}
                  />
                  <span className="settings-hint">
                    <T k="settings.rotator.flip.hint" tags={{ b: <strong /> }} />
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {/* Amplifier configuration belongs to the active radio profile. Remote
              can save only the follow-band choice here; model and port remain
              local settings. Guarded operate and band steps live in AmpStrip. */}
          <fieldset className="settings-section" id="settings-amplifier" {...fold('amplifier')}>
            <legend>{t('settings.amplifier.legend')}</legend>
            <p className="settings-note">{t('settings.amplifier.note')}</p>
            <div className="settings-grid">
              <div className="settings-field">
                <span className="settings-label">{t('settings.amplifier.model.label')}</span>
                <select
                  className="settings-input"
                  value={form.ampModel ?? ''}
                  onChange={(e) => {
                    update('ampModel', e.target.value)
                    // Only a KPA1500 has a network port; any other family goes back to serial.
                    if (e.target.value !== 'kpa' && ampPortIsNetwork(form.ampPort ?? '')) {
                      update('ampPort', '')
                    }
                  }}
                  aria-label={t('settings.amplifier.model.label')}
                >
                  <option value="">{t('settings.amplifier.model.none')}</option>
                  {AMP_FAMILIES.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.amplifier.model.hint')}</span>
              </div>

              {/* The port field appears only once a family is picked — the rotator's pattern,
                  and the reason is the same: an empty port box under "no amplifier" invites an
                  operator to fill it in and then wonder why nothing happened. */}
              {/* A KPA1500 can also be reached over the network. The choice is not stored on its
                  own: an address of the form host:port IS the network (ui/src/settings/
                  ampAddress.ts), so a radio profile carries it in the existing port field. */}
              {(form.ampModel ?? '') === 'kpa' && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.amplifier.link.label')}</span>
                  <select
                    className="settings-input"
                    value={ampPortIsNetwork(form.ampPort ?? '') ? 'network' : 'serial'}
                    onChange={(e) =>
                      update('ampPort', e.target.value === 'network' ? joinAmpAddress('', KPA_NET_PORT) : '')
                    }
                    aria-label={t('settings.amplifier.link.label')}
                  >
                    <option value="serial">{t('settings.amplifier.link.serial')}</option>
                    <option value="network">{t('settings.amplifier.link.network')}</option>
                  </select>
                  <span className="settings-hint">{t('settings.amplifier.link.hint')}</span>
                </div>
              )}
              {(form.ampModel ?? '') === 'kpa' && ampPortIsNetwork(form.ampPort ?? '') && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.amplifier.host.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={splitAmpAddress(form.ampPort ?? '').host}
                    onChange={(e) =>
                      update('ampPort', joinAmpAddress(e.target.value, splitAmpAddress(form.ampPort ?? '').port))
                    }
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t('settings.amplifier.host.label')}
                  />
                  <span className="settings-hint">{t('settings.amplifier.host.hint')}</span>
                </div>
              )}
              {(form.ampModel ?? '') === 'kpa' && ampPortIsNetwork(form.ampPort ?? '') && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.amplifier.netPort.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={1}
                    max={65535}
                    value={splitAmpAddress(form.ampPort ?? '').port}
                    onChange={(e) =>
                      update('ampPort', joinAmpAddress(splitAmpAddress(form.ampPort ?? '').host, Number(e.target.value)))
                    }
                    aria-label={t('settings.amplifier.netPort.label')}
                  />
                  <span className="settings-hint">{t('settings.amplifier.netPort.hint')}</span>
                </div>
              )}
              {(form.ampModel ?? '') !== '' && !((form.ampModel ?? '') === 'kpa' && ampPortIsNetwork(form.ampPort ?? '')) && (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.amplifier.port.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.ampPort ?? ''}
                    onChange={(e) => update('ampPort', e.target.value)}
                    autoComplete="off"
                    aria-label={t('settings.amplifier.port.label')}
                  />
                  <span className="settings-hint">{t('settings.amplifier.port.hint')}</span>
                </div>
              )}
              {/* Band-follow. Shown only once a port is set, because until then there is no
                  amplifier to follow anything and the switch would be a promise about nothing.
                  OFF by default and deliberately so: this is the one amplifier control that
                  acts without the operator's hand on it. */}
              {(form.ampModel ?? '') !== '' && (form.ampPort ?? '') !== '' && (
                <div className="settings-field">
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={form.ampFollowBand ?? false}
                      onChange={(e) => updateBool('ampFollowBand', e.target.checked)}
                    />
                    <span>{t('settings.amplifier.follow.label')}</span>
                  </label>
                  <span className="settings-hint">{t('settings.amplifier.follow.hint')}</span>
                </div>
              )}
              {/* The amplifier TX delay: how long after the key the radio loop holds Nexus's audio
                  back, so an amplifier keyed from the radio switches before RF reaches it. Shown
                  whatever the model above: an amplifier keyed from the radio's TX/linear jack needs
                  no amplifier control in Nexus. 0 to 500 in steps of 10 (Rust holds it to 500 on
                  read too); set at the station only. */}
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.amplifier.txDelay.label')}{' '}
                  <span className="settings-value">
                    {t('settings.amplifier.txDelay.value', { ms: form.ampTxDelayMs ?? 0 })}
                  </span>
                </span>
                <input disabled={locked('ampTxDelayMs')} data-setting="ampTxDelayMs"
                  className="settings-slider"
                  type="range"
                  min="0"
                  max="500"
                  step="10"
                  value={String(form.ampTxDelayMs ?? 0)}
                  onChange={(e) => updateNum('ampTxDelayMs', ampTxDelayFromInput(e.target.value))}
                  aria-label={t('settings.amplifier.txDelay.label')}
                />
                {setAtStation('ampTxDelayMs')}
                <span className="settings-hint">{t('settings.amplifier.txDelay.hint')}</span>
              </label>
            </div>
          </fieldset>

          {/* Everything Rig Control accepted because its NAME had no exclusion criterion. A
              subsystem heading in a radio app admits anything rig-adjacent, so "Rig Control"
              had grown to hold the rotator, band-edge tones, per-mode power caps, the setup
              backup, rig sharing and foreign-PTT permission — 1,011 lines, most of which an
              operator hunting a COM port had to scroll past. These are real settings and they
              keep working exactly as before; they are transmit POLICY and station plumbing, not
              the CAT link, so they get a heading that says so and stop burying it. */}
          <fieldset className="settings-section" id="settings-transmit-limits" {...fold('transmit-limits')}>
            <legend>{t('settings.transmit.legend')}</legend>
            {/* Band-edge tones live with the RIG, not with Digital: useBandEdgeTones is
                called at App top level off snap.radio.txAllowed (App.tsx:739), so the cue
                fires on phone and CW exactly as it does on FT8. It was only ever filed
                under Digital by accident. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.transmit.bandEdgeTones.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.bandEdgeTones !== false}
                  className={`toggle${form.bandEdgeTones !== false ? ' on' : ''}`}
                  onClick={() => updateBool('bandEdgeTones', form.bandEdgeTones === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.transmit.bandEdgeTones.hint')}</span>
            </div>

            <div className="settings-field">
              <span className="settings-label">{t('settings.transmit.powerCaps.label')}</span>
              <div className="settings-power-caps">
                {/* The three names are MODE names — tokens, exactly as they are everywhere else
                    in this panel — and the cap itself is a percentage. Only the prose moved. */}
                {(
                  [
                    ['Phone', 'maxPowerPhone'],
                    ['CW', 'maxPowerCw'],
                    ['Digital', 'maxPowerDigital'],
                  ] as const
                ).map(([label, key]) => (
                  <label key={key} className="settings-power-cap">
                    <span>{label}</span>
                    <input disabled={locked(key)} data-setting={key}
                      type="number"
                      min={0}
                      max={100}
                      inputMode="numeric"
                      placeholder="—"
                      value={capPct(form[key])}
                      onChange={(e) => updatePowerCap(key, e.target.value)}
                    />
                    <span className="settings-power-cap-unit">%</span>
                  </label>
                ))}
              </div>
              {setAtStation('maxPowerPhone')}
              {thisRadio()}
              <span className="settings-hint">{t('settings.transmit.powerCaps.hint')}</span>
            </div>

            {/* The high-SWR cutoff. Off by default, and DISABLED outright on a radio whose SWR
                scale Nexus cannot stand behind — `radio.swrScaleVerified` comes from the
                engine (native Icom CI-V, or a Flex's own VITA meters), and #292 is why: a
                Xiegu reads 1.2:1 on its own meter and reports 6:1 here, so a cutoff there
                would unkey that operator's transmitter on every over. Absent `radio` (the
                setup wizard, the Remote projection) reads as unverified, which is the safe
                direction for a control that stops transmissions. The engine refuses it
                independently — this is the explanation, not the guard.

                ⚠️ AND A THIRD STATE, which is the one that was lying (2026-09-20). A Flex's
                scale IS on the allow-list, but the only thing that PRODUCES it is the native
                VITA meter worker, which runs only under the native panadapter — off by
                default. So the stock Flex station read "verified" while nothing was
                measuring. `radio.flexMeterStream` is that worker, observed from the object
                rather than from `flexNativePan` (the toggle stands with no radio address, or
                with a start that failed).

                LEFT ENABLED, NOT DISABLED, deliberately. Disabled here means "this radio can
                never do this" (#292, a bench fact the operator cannot change); this is
                temporary and self-serviceable, and greying the control out would hide it at
                the moment they are trying to make it work, while the stored preference stays
                live in the engine and would take effect the instant the worker came up. The
                warning REPLACES the reassuring text rather than sitting beside it, so the
                false all-clear is gone either way, and it names the control that fixes it —
                which a disabled toggle cannot. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.transmit.swrStop.label')}</span>
                <button disabled={locked('swrStopEnabled') || !radio?.swrScaleVerified} data-setting="swrStopEnabled"
                  type="button"
                  role="switch"
                  aria-checked={form.swrStopEnabled === true}
                  className={`toggle${form.swrStopEnabled === true ? ' on' : ''}`}
                  onClick={() => updateBool('swrStopEnabled', form.swrStopEnabled !== true)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <label className="settings-power-cap">
                <span>{t('settings.transmit.swrStop.threshold')}</span>
                <input disabled={locked('swrStopThreshold') || !radio?.swrScaleVerified || form.swrStopEnabled !== true}
                  data-setting="swrStopThreshold"
                  type="number"
                  min={1}
                  max={99}
                  step={0.1}
                  inputMode="decimal"
                  value={form.swrStopThreshold ?? 2.5}
                  onChange={(e) => updateSwrThreshold(e.target.value)}
                />
                <span className="settings-power-cap-unit">:1</span>
              </label>
              {setAtStation('swrStopEnabled')}
              {/* ⚠️ THE MODEL COMES FROM THE ACTIVE RADIO, NOT FROM `form`. `form` mirrors
                  `editingRadioId`, which is decoupled from `activeRadioId` (see :1464) — while
                  `radio` is always the ACTIVE radio's live state. Reading the two together asked
                  ONE question of TWO different radios, and both directions were wrong on a
                  dual-radio station: opening a non-Flex profile while a Flex operates restored
                  `hint`, the reassuring line about a cutoff that cannot fire — the exact false
                  all-clear this branch exists to delete; and opening the Flex profile while a
                  verified radio operates warned that a LIVE cutoff was dead, which teaches the
                  operator to distrust a warning that is usually right.
                  This file already forbids the same mistake for `test_cat` at :2452 — "a green
                  tick earned by the OTHER radio … it's what hid the CAT-flip bug through a whole
                  review." Found by the operator review of the pushed range, 2026-09-21. */}
              <span className="settings-hint">
                {!radio?.swrScaleVerified
                  ? t('settings.transmit.swrStop.unverified')
                  : [2036, 23005].includes(
                        form.radios?.find((r) => r.id === form.activeRadio)?.rigModel ??
                          form.rigModel,
                      ) && radio?.flexMeterStream !== true
                    ? t('settings.transmit.swrStop.noMeterStream')
                    : t('settings.transmit.swrStop.hint')}
              </span>
            </div>

            {/* THE TUNE TIMEOUT (#487): the auto-release on a key-down tune carrier. It applies to
                Tune on every screen, so it sits with the transmit limits, beside the SWR cutoff,
                rather than in the FT8 group it used to be in. Same key, same save rule. */}
            <div className="settings-field">
              <label>
                <span className="settings-label">{t('settings.transmit.tuneTimeout.label')}</span>
                <input disabled={locked('tuneTimeoutSecs')} data-setting="tuneTimeoutSecs"
                  className="settings-input"
                  type="number"
                  min={1}
                  max={120}
                  value={form.tuneTimeoutSecs || 12}
                  onChange={(e) => {
                    // '' must mean "back to the 12 s default" — the generic
                    // numeric coercion turned a cleared field into a saved 0.
                    markDirty()
                    const n = e.target.value === '' ? 12 : Math.max(1, Number(e.target.value) || 12)
                    setForm((prev) => (prev ? { ...prev, tuneTimeoutSecs: n } : prev))
                  }}
                />
                {setAtStation('tuneTimeoutSecs')}
              </label>
              <span className="settings-hint">{t('settings.transmit.tuneTimeout.hint')}</span>
            </div>

            {/* PARSEC PRESENCE MODE (operator sign-off 2026-09-27 — a transmit-path feature, scoped
                exactly): when the operator's Parsec session drops, the station stops a latched PTT,
                continuous RTTY/PSK and Tune through their own stop paths. Stop-only and OFF by
                default; the engine is the guard (engine/parsec_presence.rs) and this is the switch
                and its explanation. Offered where the watcher runs — a Windows station, the Parsec
                host — explained as unavailable elsewhere, and never on the Remote page: the key is
                withheld from Remote's settings projection and that page's surface is frozen. The
                readout is what the station last found in Parsec's log, shown only while the switch
                AND the station both say the mode is on, so an unsaved flip never shows a status
                that belongs to the other setting. */}
            {parsecSwitchPlacement(IS_WINDOWS) === 'offered' && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.transmit.parsecStop.label')}</span>
                  <button disabled={locked('parsecPresenceStop')} data-setting="parsecPresenceStop"
                    type="button"
                    role="switch"
                    aria-checked={form.parsecPresenceStop === true}
                    className={`toggle${form.parsecPresenceStop === true ? ' on' : ''}`}
                    onClick={() => updateBool('parsecPresenceStop', form.parsecPresenceStop !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {setAtStation('parsecPresenceStop')}
                <span className="settings-hint">{t('settings.transmit.parsecStop.hint')}</span>
                {form.parsecPresenceStop === true && parsecPresence && (
                  <span className="settings-hint" role="status">
                    {parsecStatusText(parsecPresence.status)}
                  </span>
                )}
              </div>
            )}
            {parsecSwitchPlacement(IS_WINDOWS) === 'unavailable' && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.transmit.parsecStop.label')}</span>
                <span className="settings-hint">{t('settings.transmit.parsecStop.unavailable')}</span>
              </div>
            )}

            <p className="settings-note">
              <T
                k="settings.transmit.note"
                tags={{ b: <strong />, code: <code />, em: <em /> }}
              />
            </p>

            {/* Sharing the rig with another program (#48, rogerloxton). A serial port is
                exclusive-open, so while Nexus holds it nothing else can — which is why VarAC
                and FreeDV cannot reach the radio and why the answer looks like "quit Nexus".
                But Nexus does not hoard the rig: it drives it through Hamlib's rigctld, which
                is a SERVER, and VarAC, FreeDV, WSJT-X, JS8Call, N1MM and fldigi all speak that
                protocol as "Hamlib NET rigctl". Pointing them here shares the radio live, both
                programs at once, no swapping cables and nothing to release.

                The address existed all along — `rigctld_port` is per-radio and validated
                unique — and was simply never shown to anyone. That is the whole defect. */}

            {/* THE share affordance (#53) — one block, and it advertises the CAT BROKER, not the
                Hamlib daemon's port. The daemon is torn down by Test CAT and every CAT-config
                save (eleven trigger fields), and rogerloxton's VarAC log shows what a shared
                client sees when its server restarts or stalls behind our serial polling: empty
                reads and doubled replies. The broker is Nexus itself answering from live state —
                microseconds, and it survives every reconfiguration. The Advanced broker toggle
                that used to live separately is merged here: two share affordances meant neither
                told the whole story. */}
            <div className="settings-field">
              <span className="settings-label" id="settings-label-catBroker">{t('settings.transmit.share.label')}</span>
              <div className="rig-share-row">
                <button disabled={locked('catBroker')} data-setting="catBroker"
                  type="button"
                  role="switch"
                  aria-labelledby="settings-label-catBroker"
                  aria-checked={form.catBroker}
                  className={`toggle${form.catBroker ? ' on' : ''}`}
                  onClick={() => updateBool('catBroker', !form.catBroker)}
                >
                  <span className="toggle-knob" />
                </button>
                {setAtStation('catBroker')}
                {/* #165: WITH THE BIND REFUSED, THE ADDRESS IS NOT A FACT. The reporter runs
                    their own rigctld on 4532, so Nexus's broker asks for a port that is gone
                    — and this block printed `127.0.0.1:4532` regardless, an address to paste
                    into WSJT-X that nothing was listening on, beside a Copy button offering to
                    hand it over. The refusal had a sentence written for it from the first day;
                    it went to the connection log, which is not where anyone looks.

                    So the address and its Copy button are replaced, not annotated: an address
                    that is wrong is worse than no address, and the sentence in its place names
                    the switch directly above it as the way out. The engine writes this lane on
                    every broker decision in both directions, so a collision the operator fixes
                    clears it with no save and no restart. */}
                {form.catBroker && radio?.catShareError && (
                  <span className="rig-share-fault" role="alert">
                    {radio.catShareError}
                  </span>
                )}
                {/* #165: the port sharing REALLY serves on. When another program already holds
                    the port in Settings, the broker leaves it alone and moves to the next free
                    one, so the address to paste is the station's answer, not the setting. */}
                {form.catBroker && !radio?.catShareError && (
                  <>
                    <code className="rig-share-addr mono">
                      127.0.0.1:{sharePort}
                    </code>
                    <button
                      type="button"
                      className="settings-linkbtn"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(`127.0.0.1:${sharePort}`)
                          .catch(() => {})
                      }}
                      title={t('settings.transmit.share.copy.title')}
                    >
                      {t('settings.transmit.share.copy.action')}
                    </button>
                  </>
                )}
              </div>
              {form.catBroker && !radio?.catShareError && sharePort !== (form.catBrokerPort || 4532) && (
                <span className="settings-hint rig-share-moved" role="status">
                  {t('settings.transmit.share.moved', { wanted: form.catBrokerPort || 4532, port: sharePort })}
                </span>
              )}
              {/* The PROGRAM NAMES (VarAC, FreeDV, WSJT-X, JS8Call, fldigi) and the rig-model
                  name `Hamlib NET rigctl` are the other software's own, so they are written in
                  the sentence and emphasised by the markers this call site supplies. */}
              {form.catBroker ? (
                <span className="settings-hint">
                  <T k="settings.transmit.share.hint.on" tags={{ b: <strong />, em: <em /> }} />
                </span>
              ) : (
                <span className="settings-hint">
                  <T k="settings.transmit.share.hint.off" tags={{ em: <em /> }} />
                </span>
              )}
              {form.catBroker && (form.radios?.length ?? 0) > 1 && (
                <span className="settings-hint">
                  <T
                    k="settings.transmit.share.hint.direct"
                    tags={{
                      em: <em />,
                      code: <code className="rig-share-direct mono" />,
                    }}
                    vals={{ address: `127.0.0.1:${form.rigctldPort || 4534}` }}
                  />
                </span>
              )}
              {form.catBroker && (
                <div className="settings-field">
                  <span className="settings-label" id="settings-label-catBrokerPtt">{t('settings.transmit.foreignPtt.label')}</span>
                  <button disabled={locked('catBrokerPtt')} data-setting="catBrokerPtt"
                    type="button"
                    role="switch"
                    aria-labelledby="settings-label-catBrokerPtt"
                    aria-checked={form.catBrokerPtt ?? false}
                    className={`toggle${form.catBrokerPtt ? ' on' : ''}`}
                    onClick={() => updateBool('catBrokerPtt', !form.catBrokerPtt)}
                  >
                    <span className="toggle-knob" />
                  </button>
                  {setAtStation('catBrokerPtt')}
                  <span className="settings-hint">{t('settings.transmit.foreignPtt.hint')}</span>
                </div>
              )}
            </div>

            {/* "Share by TCI": the other way to share this radio, for programs that speak TCI. Its
                own switch beside the CAT broker's; both may be on. */}
            <TciServerSettings
              form={form}
              status={radio?.tciServer}
              onSwitch={updateBool}
              onPort={(port) => updateNum('tciServerPort', port)}
              onDisconnect={(id) => {
                void withErrorToast(
                  () => tciServerDisconnect(id),
                  t('settings.transmit.tciServer.disconnect.failed'),
                )
              }}
              locked={locked}
              setAtStation={setAtStation}
            />
            {/* FreeDV's own app beside Nexus, RECEIVE ONLY (`tempo_app::freedv`): the contacts it
                logs land in the log, and the calls it hears are listed in the Phone FreeDV pane.
                Its rig control is the share block above; these are its two hand-offs back. The
                address and port numbers are invariant tokens. Like the share block, a bind the
                system refused replaces the address with the sentence saying why. */}
            <div className="settings-field" data-testid="freedv-settings">
              <span className="settings-label">{t('settings.transmit.freedv.log.label')}</span>
              <div className="rig-share-row">
                <button disabled={locked('freedvLog')} data-setting="freedvLog"
                  type="button"
                  role="switch"
                  aria-checked={form.freedvLog ?? true}
                  aria-label={t('settings.transmit.freedv.log.label')}
                  className={`toggle${(form.freedvLog ?? true) ? ' on' : ''}`}
                  onClick={() => updateBool('freedvLog', !(form.freedvLog ?? true))}
                >
                  <span className="toggle-knob" />
                </button>
                {(form.freedvLog ?? true) && freedv?.logError && (
                  <span className="rig-share-fault" role="alert">{freedv.logError}</span>
                )}
                {/* Port 0 is the listener switched off (the backend binds nothing): no address. */}
                {(form.freedvLog ?? true) && !freedv?.logError && (form.freedvLogPort ?? 2239) === 0 && (
                  <span className="settings-hint">{t('settings.transmit.freedv.logPort.off')}</span>
                )}
                {(form.freedvLog ?? true) && !freedv?.logError && (form.freedvLogPort ?? 2239) !== 0 && (
                  <code className="rig-share-addr mono">{form.logIntakeLan ? '0.0.0.0' : '127.0.0.1'}:{form.freedvLogPort ?? 2239}</code>
                )}
              </div>
              {setAtStation('freedvLog')}
              <span className="settings-hint">{t('settings.transmit.freedv.log.hint')}</span>
              {(form.freedvLog ?? true) && freedv?.intakeProgram && freedv.intakeUnix != null && (
                <span className="settings-hint" role="status" data-testid="intake-last">
                  {t('settings.transmit.freedv.last', {
                    program: programLabel(freedv.intakeProgram),
                    call: freedv.intakeCall ?? '',
                    time: fmtUtc(freedv.intakeUnix),
                  })}
                </span>
              )}
              {(form.freedvLog ?? true) && freedv?.notice && (
                <span className="settings-hint" role="status">{freedv.notice}</span>
              )}
              {(form.freedvLog ?? true) && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.transmit.freedv.logPort.label')}</span>
                  <input disabled={locked('freedvLogPort')} data-setting="freedvLogPort"
                    className="settings-input"
                    type="number"
                    inputMode="numeric"
                    value={String(form.freedvLogPort ?? 2239)}
                    placeholder="2239"
                    onChange={(e) => update('freedvLogPort', e.target.value)}
                    autoComplete="off"
                  />
                  {setAtStation('freedvLogPort')}
                </label>
              )}
              {/* Off by default: the port is this computer's alone until the operator lets in the
                  devices on their own network (private addresses only, `tempo_app::log_intake`). */}
              {(form.freedvLog ?? true) && (
                <>
                  <span className="settings-label">{t('settings.transmit.freedv.lan.label')}</span>
                  <div className="rig-share-row">
                    <button disabled={locked('logIntakeLan')} data-setting="logIntakeLan"
                      type="button"
                      role="switch"
                      aria-checked={form.logIntakeLan ?? false}
                      aria-label={t('settings.transmit.freedv.lan.label')}
                      className={`toggle${form.logIntakeLan ? ' on' : ''}`}
                      onClick={() => updateBool('logIntakeLan', !form.logIntakeLan)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </div>
                  {setAtStation('logIntakeLan')}
                  <span className="settings-hint">{t('settings.transmit.freedv.lan.hint')}</span>
                  {form.logIntakeLan && (
                    <label className="settings-field">
                      <span className="settings-label">{t('settings.transmit.freedv.peer.label')}</span>
                      <input disabled={locked('logIntakePeer')} data-setting="logIntakePeer"
                        className="settings-input mono"
                        type="text"
                        value={form.logIntakePeer ?? ''}
                        placeholder="192.168.1.40"
                        onChange={(e) => update('logIntakePeer', e.target.value)}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {setAtStation('logIntakePeer')}
                      <span className="settings-hint">{t('settings.transmit.freedv.peer.hint')}</span>
                    </label>
                  )}
                </>
              )}
              <span className="settings-label">{t('settings.transmit.freedv.heard.label')}</span>
              <div className="rig-share-row">
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.freedvHeard ?? false}
                  aria-label={t('settings.transmit.freedv.heard.label')}
                  className={`toggle${form.freedvHeard ? ' on' : ''}`}
                  onClick={() => updateBool('freedvHeard', !form.freedvHeard)}
                >
                  <span className="toggle-knob" />
                </button>
                {form.freedvHeard && freedv?.heardError && (
                  <span className="rig-share-fault" role="alert">{freedv.heardError}</span>
                )}
              </div>
              <span className="settings-hint">{t('settings.transmit.freedv.heard.hint')}</span>
            </div>
          </fieldset>
          </>
          )}

          {/* ---- Audio ---- */}

          {/* ---- FT8 and FT4 — was "Operating", then "Digital (FT8/FT4)"; ~90% FT8 sequencing/decoder knobs ---- */}
          {tab === 'ft' && (
          <fieldset className="settings-section" id="settings-digital-ft8-ft4" {...fold('digital-ft8-ft4')} {...cards('digital-ft8-ft4')}>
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
                <div className="settings-field">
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
                  <span className="settings-hint">
                    On = transmit in the even/1st T/R slots; off = odd/2nd. The two stations in a QSO
                    must pick <strong>opposite</strong> periods. Also on the top bar (Tx 1st / Tx 2nd).
                  </span>
                </div>

                <label className="settings-field">
                  <span className="settings-label">Tx Watchdog (min)</span>
                  <input disabled={locked('txWatchdogMin')} data-setting="txWatchdogMin"
                    className="settings-input"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    value={String(form.txWatchdogMin)}
                    placeholder="6"
                    onChange={(e) => update('txWatchdogMin', e.target.value)}
                    autoComplete="off"
                  />
                  {setAtStation('txWatchdogMin')}
                  <span className="settings-hint">Auto-halt TX after this many minutes (0 = off).</span>
                </label>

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

                {/* TUNE POWER (#, the MFJ-loop report). The one control in these two sub-groups
                    whose strings come from the CATALOG, and deliberately: the English-only rule
                    above exists because MOVING the FT-mode TX/timing wording risks WSJT-X parity
                    that CI cannot check. Nothing is being moved here — this control is new, WSJT-X
                    has no equivalent, and it is on no cockpit's stop-line census. Its hint carries
                    a correctness warning (it can only turn the rig DOWN) that a German, Spanish or
                    French operator needs exactly as much as an English one.

                    ⚠️ `Option<u8>`: EMPTY MEANS null, not 0. `None` is load-bearing — the radio
                    loop declines to touch the power at all rather than guess, because leaving a
                    rig at 10 W for the rest of a session is a worse bug than the one this fixes.
                    A 0 here would read as "tune at zero power". */}
                <div className="settings-field">
                  <label>
                    <span className="settings-label">{t('settings.digital.tunePower.label')}</span>
                    <input
                      className="settings-input"
                      type="number"
                      min={1}
                      max={100}
                      value={form.tunePowerPct ?? ''}
                      onChange={(e) => {
                        markDirty()
                        const raw = e.target.value
                        const pct =
                          raw === '' ? null : Math.min(100, Math.max(1, Number(raw) || 1))
                        setForm((prev) => (prev ? { ...prev, tunePowerPct: pct } : prev))
                      }}
                    />
                  </label>
                  <span className="settings-hint">{t('settings.digital.tunePower.hint')}</span>
                  {/* On the Flex native client with Tune as the radio's own carrier, the radio's
                      tune power is used and Nexus writes none: the row says so, with the value. */}
                  {radio?.flexTune && (
                    <span className="settings-hint">
                      {radio.flexTune.powerPct != null
                        ? t('settings.digital.tunePower.flexHint', { pct: radio.flexTune.powerPct })
                        : t('settings.digital.tunePower.flexHintNoValue')}
                    </span>
                  )}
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

                <div className="settings-field">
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
                  <span className="settings-hint">
                    Stations your auto-responder must never answer when they reply to your CQ —
                    they are passed over for the next caller, and shown dimmed (or hidden) in the
                    roster and Band Activity. Base call matched, so PD2BS also blocks PD2BS/P.
                    Alt-double-click any decode or roster row does the same thing. Saved as you
                    leave the field.
                  </span>
                </div>

                <div className="settings-field">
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
                </div>

                <div className="settings-field">
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={form.chatImplicitAck ?? true}
                      onChange={(e) => updateBool('chatImplicitAck', e.target.checked)}
                    />
                    <span className="settings-label">Tempo chat: a reply counts as received</span>
                  </label>
                  <span className="settings-hint">
                    When the station you messaged sends a complete message back, stop re-sending and
                    mark yours "confirmed" (works even when the other side isn't Nexus). A real ACK
                    still upgrades it to "Delivered ✓".
                  </span>
                </div>

                <div className="settings-field">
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
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">
                    When several stations answer your CQ, which to work first.
                  </span>
                </div>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.digital.logging.title')}</span>
              <div className="settings-grid">
                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.autoLog.hint')}</span>
                </div>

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

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.reportsToComments.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.preferRrr.hint')}</span>
                  <span className="settings-hint">
                    {rr73Refused(form.mycall)
                      ? t('settings.digital.preferRrr.compound', { call: form.mycall.trim().toUpperCase() })
                      : t('settings.digital.preferRrr.ft4')}
                  </span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.clearDxAfterLog.hint')}</span>
                </div>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.digital.decoder.title')}</span>
              <div className="settings-grid">
                <JtdxDecoderFields form={form} setForm={setForm} markDirty={markDirty} locked={locked} decodeLoad={decodeLoad} />
                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.decodeDepth.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.passband.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.apDecode.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.apCqOnly.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.singleDecode.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.eraseDecodesAfterBandChange.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.dxpedition.hint')}</span>
                </div>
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
                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.journeyStreak.hint')}</span>
                </div>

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

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.harq.hint')}</span>
                </div>

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.digital.clockCheck.hint')}</span>
                </div>

                {/* The placeholder below is a POWER in watts — a token, so it stays written
                    here exactly as the example addresses and device names in Rig & CAT do. */}
                <div className="settings-field">
                  <label className="settings-label" htmlFor="station-power">
                    {t('settings.digital.stationPower.label')}
                  </label>
                  <input
                    id="station-power"
                    className="settings-input"
                    type="number"
                    min="0"
                    step="1"
                    inputMode="decimal"
                    value={form.stationPowerW ?? ''}
                    onChange={(e) => {
                      markDirty()
                      const raw = e.target.value.trim()
                      const num = raw === '' ? null : Number(raw)
                      setForm((prev) =>
                        prev
                          ? {
                              ...prev,
                              stationPowerW:
                                num !== null && Number.isNaN(num) ? prev.stationPowerW : num,
                            }
                          : prev,
                      )
                    }}
                  />
                  <span className="settings-hint">{t('settings.digital.stationPower.hint')}</span>
                </div>
                {/* #534. Beside Station power because it logs that figure. Per radio (it rides the
                    radio patch); LOGGING ONLY — nothing here touches RF power or keying. */}
                <label className="settings-field">
                  <span className="settings-label">{t('settings.digital.stationPowerWithAmp.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.logStationPowerWithAmp ?? false}
                    className={`toggle${form.logStationPowerWithAmp ? ' on' : ''}`}
                    onClick={() => updateBool('logStationPowerWithAmp', !form.logStationPowerWithAmp)}
                  >
                    <span className="toggle-knob" />
                  </button>
                  <span className="settings-hint">{t('settings.digital.stationPowerWithAmp.hint')}</span>
                </label>
                {/* Units moved to Station ▸ Operator & Radio (#248) — it is app-wide. */}
              </div>
            </div>
          </fieldset>
          )}

          {/* ---- Weak-signal and beacons: the five rarely needed modes under one heading, each
              keeping its own legend and anchor. For a new operator the whole group folds to its
              heading; a deep link or search pick to one of the five opens it. ---- */}
          {tab === 'weaksignal' && (
          <fieldset className="settings-section" id="settings-weak-signal" {...fold('weak-signal')} {...cards('weak-signal')}>
            <legend>{t('settings.weakSignal.legend')}</legend>
            <div className="settings-subsections">
          {/* ---- JT65: submode only. One fixed 60 s period, unlike the others. ---- */}
          {tab === 'weaksignal' && (
          <fieldset className="settings-section" id="settings-jt65" {...fold('jt65')}>
            <legend>{t('settings.jt65.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.jt65.submode.label')}</span>
                {/* The <option> VALUE is the WSJT-X submode index the settings file stores;
                    only the label is read, and the A/B/C in it is the submode's own name. */}
                <select
                  className="settings-input"
                  value={String(form.jt65Submode ?? 0)}
                  onChange={(e) => updateNum('jt65Submode', Number(e.target.value))}
                >
                  <option value="0">{t('settings.jt65.submode.a')}</option>
                  <option value="1">{t('settings.jt65.submode.b')}</option>
                  <option value="2">{t('settings.jt65.submode.c')}</option>
                </select>
                <span className="settings-hint">{t('settings.jt65.submode.hint')}</span>
              </label>
            </div>
            <span className="settings-hint">{t('settings.jt65.hint')}</span>
          </fieldset>
          )}

          {/* ---- MSK144: meteor scatter. Period is the whole setting. ---- */}
          {tab === 'weaksignal' && (
          <fieldset className="settings-section" id="settings-msk144" {...fold('msk144')}>
            <legend>{t('settings.msk144.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.msk144.period.label')}</span>
                {/* "10 s" carries no prose at all — it is a period and its unit, so there is
                    nothing in it to translate and it stays written here. */}
                <select
                  className="settings-input"
                  value={String(form.msk144PeriodS ?? 15)}
                  onChange={(e) => updateNum('msk144PeriodS', Number(e.target.value))}
                >
                  <option value="5">{t('settings.msk144.period.fast')}</option>
                  <option value="10">10 s</option>
                  <option value="15">{t('settings.msk144.period.standard')}</option>
                  <option value="30">{t('settings.msk144.period.sparse')}</option>
                </select>
                <span className="settings-hint">{t('settings.msk144.period.hint')}</span>
              </label>
            </div>
            <span className="settings-hint">{t('settings.msk144.hint')}</span>
          </fieldset>
          )}

          {/* ---- Beacons (WSPR / FST4W). A SEPARATE surface from the QSO modes:
               there is no exchange, only a schedule. Off by default — beaconing
               keys the radio unattended, so it is always an explicit choice. ---- */}
          {tab === 'weaksignal' && (() => {
          // Round Robin is active only with a real rotation: a slot picked AND ≥2
          // stations in it. slots=1 is degenerate (the rotation would claim every
          // interval), so the engine falls back to the transmit-% schedule (#101b).
          const rrActive = (form.beaconRrSlot ?? 0) > 0 && (form.beaconRrSlots ?? 0) >= 2
          const rrDegenerate = (form.beaconRrSlot ?? 0) > 0 && (form.beaconRrSlots ?? 0) < 2
          return (
          <fieldset className="settings-section" id="settings-beacons-wspr-fst4w" {...fold('beacons-wspr-fst4w')}>
            <legend>{t('settings.beacons.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.beacons.txPercent.label')}</span>
                <input data-setting="beaconTxPercent"
                  className="settings-input"
                  type="number"
                  min={0}
                  max={100}
                  disabled={locked('beaconTxPercent') || (rrActive)}
                  title={rrActive ? t('settings.beacons.txPercent.title') : undefined}
                  value={String(form.beaconTxPercent ?? 0)}
                  onChange={(e) => updateNum('beaconTxPercent', Number(e.target.value))}
                />
                {setAtStation('beaconTxPercent')}
                <span className="settings-hint">
                  {rrActive ? (
                    <T k="settings.beacons.txPercent.hint.roundRobin" tags={{ b: <strong /> }} />
                  ) : (
                    t('settings.beacons.txPercent.hint')
                  )}
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.beacons.power.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={60}
                  value={String(form.beaconPowerDbm ?? 0)}
                  onChange={(e) => updateNum('beaconPowerDbm', Number(e.target.value))}
                />
                <span className="settings-hint">
                  <T k="settings.beacons.power.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.beacons.rrSlot.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={10}
                  value={String(form.beaconRrSlot ?? 0)}
                  onChange={(e) => updateNum('beaconRrSlot', Number(e.target.value))}
                />
                <span className="settings-hint">{t('settings.beacons.rrSlot.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.beacons.rrSlots.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={10}
                  value={String(form.beaconRrSlots ?? 0)}
                  onChange={(e) => updateNum('beaconRrSlots', Number(e.target.value))}
                />
                <span className="settings-hint">
                  {rrDegenerate ? (
                    <T k="settings.beacons.rrSlots.hint.degenerate" tags={{ b: <strong /> }} />
                  ) : (
                    t('settings.beacons.rrSlots.hint')
                  )}
                </span>
              </label>
            </div>
            <span className="settings-hint">{t('settings.beacons.hint')}</span>
          </fieldset>
          )
          })()}

          {/* ---- FST4 / FST4W: one period setting, shared. Same decoder, same
               slot clock; the tier picks QSO vs beacon. ---- */}
          {tab === 'weaksignal' && (
          <fieldset className="settings-section" id="settings-fst4" {...fold('fst4')}>
            <legend>{t('settings.fst4.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.fst4.period.label')}</span>
                {/* The five rows with no prose beside them are a period and its unit — nothing
                    in them to translate, so they stay written here. */}
                <select
                  className="settings-input"
                  value={String(form.fst4PeriodS ?? 120)}
                  onChange={(e) => updateNum('fst4PeriodS', Number(e.target.value))}
                >
                  <option value="15">15 s</option>
                  <option value="30">30 s</option>
                  <option value="60">60 s</option>
                  <option value="120">{t('settings.fst4.period.shortestBeacon')}</option>
                  <option value="300">300 s</option>
                  <option value="900">900 s</option>
                  <option value="1800">{t('settings.fst4.period.deepest')}</option>
                </select>
                <span className="settings-hint">{t('settings.fst4.period.hint')}</span>
              </label>
            </div>
            <span className="settings-hint">
              <T k="settings.fst4.hint" tags={{ b: <strong />, code: <code /> }} />
            </span>
          </fieldset>
          )}

          {/* ---- Q65: period + submode. Both change the on-air signal AND the
               decode frame length, so they belong with the mode, not the radio. ---- */}
          {tab === 'weaksignal' && (
          <fieldset className="settings-section" id="settings-q65" {...fold('q65')}>
            <legend>{t('settings.q65.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.q65.period.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.q65PeriodS ?? 60)}
                  onChange={(e) => updateNum('q65PeriodS', Number(e.target.value))}
                >
                  <option value="15">{t('settings.q65.period.tropo')}</option>
                  <option value="30">{t('settings.q65.period.meteor')}</option>
                  <option value="60">{t('settings.q65.period.eme')}</option>
                  <option value="120">{t('settings.q65.period.deepEme')}</option>
                  <option value="300">{t('settings.q65.period.microwaveEme')}</option>
                </select>
                <span className="settings-hint">
                  <T k="settings.q65.period.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.q65.submode.label')}</span>
                {/* The <option> VALUE is the submode index the settings file stores; only the
                    label is read, and the A…E in it is the submode's own name. */}
                <select
                  className="settings-input"
                  value={String(form.q65Submode ?? 0)}
                  onChange={(e) => updateNum('q65Submode', Number(e.target.value))}
                >
                  <option value="0">{t('settings.q65.submode.a')}</option>
                  <option value="1">{t('settings.q65.submode.b')}</option>
                  <option value="2">{t('settings.q65.submode.c')}</option>
                  <option value="3">{t('settings.q65.submode.d')}</option>
                  <option value="4">{t('settings.q65.submode.e')}</option>
                </select>
                <span className="settings-hint">{t('settings.q65.submode.hint')}</span>
              </label>
            </div>
            <span className="settings-hint">{t('settings.q65.hint')}</span>
          </fieldset>
          )}
            </div>
          </fieldset>
          )}

          {/* ---- Digital quick-reply macros (moved out of the old Alerts/Macros orphan) ---- */}
          {tab === 'ft' && (
          <fieldset className="settings-section" id="settings-quick-reply-macros" {...fold('quick-reply-macros')}>
            <legend>{t('settings.quickReply.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.quickReply.chat.label')}</span>
                <ListInput disabled={locked('macros')}
                  className="settings-input"
                  type="text"
                  entries={form.macros.chat}
                  onText={(raw) => updateMacros('chat', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.quickReply.chat.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{MACRO_SET_QSO}</span>
                <ListInput disabled={locked('macros')}
                  className="settings-input"
                  type="text"
                  entries={form.macros.qso}
                  onText={(raw) => updateMacros('qso', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.quickReply.qso.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.quickReply.band.label')}</span>
                <ListInput disabled={locked('macros')}
                  className="settings-input"
                  type="text"
                  entries={form.macros.band}
                  onText={(raw) => updateMacros('band', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.quickReply.band.hint')}</span>
              </label>
            </div>
          </fieldset>
          )}

          {/* ---- Phone (SSB / FM) ----
               MIGRATED to the string catalog (i18n/hardcoded-strings.test.ts) with the CW tab
               and the rest of the per-mode sections. The <select> VALUES are persisted tokens
               and stay here, as do the CTCSS tones and their unit. */}
          {tab === 'phone' && (
          <fieldset className="settings-section" id="settings-phone" {...fold('phone')} {...cards('phone')}>
            <legend>{t('settings.phone.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.phone.mode.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.phone.mode.label')}</span>
                <select
                  className="settings-input"
                  value={form.phoneMode}
                  onChange={(e) => update('phoneMode', e.target.value)}
                >
                  <option value="ssb">{t('settings.phone.mode.ssb')}</option>
                  <option value="fm">{t('settings.phone.mode.fm')}</option>
                </select>
                <span className="settings-hint">{t('settings.phone.mode.hint')}</span>
              </label>

              {form.phoneMode === 'fm' && (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.phone.shift.label')}</span>
                    <select
                      className="settings-input"
                      value={form.rptrShift}
                      onChange={(e) => update('rptrShift', e.target.value)}
                    >
                      <option value="simplex">{t('settings.phone.shift.simplex')}</option>
                      <option value="plus">{t('settings.phone.shift.plus')}</option>
                      <option value="minus">{t('settings.phone.shift.minus')}</option>
                    </select>
                    <span className="settings-hint">{t('settings.phone.shift.hint')}</span>
                  </label>

                  <label className="settings-field">
                    <span className="settings-label">{t('settings.phone.ctcss.label')}</span>
                    <select
                      className="settings-input"
                      value={String(form.ctcssToneHz)}
                      onChange={(e) =>
                        setForm((p) => (p ? { ...p, ctcssToneHz: Number(e.target.value) } : p))
                      }
                    >
                      <option value="0">{t('settings.phone.ctcss.off')}</option>
                      {CTCSS_TONES.map((tone) => (
                        <option key={tone} value={String(tone)}>
                          {tone.toFixed(1)} {UNIT_HZ}
                        </option>
                      ))}
                    </select>
                    <span className="settings-hint">{t('settings.phone.ctcss.hint')}</span>
                  </label>
                </>
              )}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.phone.mic.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.phone.voiceMic.label')}</span>
                <select
                  className="settings-input"
                  value={form.voiceMicDevice ?? ''}
                  onChange={(e) => update('voiceMicDevice', e.target.value)}
                >
                  <option value="">{t('settings.phone.voiceMic.default')}</option>
                  {voiceMicOptions.map((d) => (
                    <option key={d} value={d}>
                      {audioLabel(d, 'input')}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.phone.voiceMic.hint')}</span>
              </label>
              <span className="settings-hint">{t('settings.phone.mic.hint')}</span>
            </div>
          </fieldset>
          )}

          {/* ---- CW — the standalone CW home (keyer + F-key macros) ---- */}
          {tab === 'cw' && (
          <fieldset className="settings-section" id="settings-cw" {...fold('cw')} {...cards('cw')}>
            <legend>{t('settings.cw.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.cw.keyer.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.keyer.label')}</span>
                <select disabled={locked('cwKeyer')} data-setting="cwKeyer"
                  className="settings-input"
                  value={form.cwKeyer ?? 'cat'}
                  onChange={(e) => update('cwKeyer', e.target.value)}
                >
                  <option value="cat">{t('settings.cw.keyer.cat')}</option>
                  <option value="serial">{t('settings.cw.keyer.serial')}</option>
                  <option value="winkeyer">{t('settings.cw.keyer.winkeyer')}</option>
                  <option value="soundcard">{t('settings.cw.keyer.soundcard')}</option>
                </select>
                {setAtStation('cwKeyer')}
                {thisRadio()}
                <span className="settings-hint">
                  <T k="settings.cw.keyer.hint" tags={{ b: <strong /> }} />
                </span>
                {/* CAT KEYING IS UNPROVEN ON THIS RADIO (field report, Yaesu FTX-1: "Try send a
                    cw, never went to tx"). The rule is the backend's — see
                    `rigmodels::cat_cw_unproven_rig_models` for the wire measurement behind it.
                    A NOTICE, not a block: the keyer stays selectable and keeps working if it
                    works. Shown only when the operator has actually CHOSEN the CAT keyer, so an
                    FTX-1 owner on a WinKeyer is never nagged about a backend he is not using. */}
                {(form.cwKeyer ?? 'cat') === 'cat' && catCwUnprovenModels.includes(form.rigModel) && (
                  <span className="settings-warn" role="status">
                    ⚠ <T k="settings.cw.keyer.unproven" tags={{ b: <strong /> }} />
                  </span>
                )}
                {/* THIS RIG MODEL'S HAMLIB CANNOT SEND MORSE (every Xiegu model, many older rigs):
                    its `b` is refused every time, so the CAT keyer can never key it. Measured from
                    the bundled Hamlib (`rigmodels::CAT_CW_NO_MORSE_RIGS`). Worded about the rig
                    MODEL, never the radio: the radio may key from another model's driver. A
                    notice, not a block, and only while the CAT keyer is the one chosen. Only on a
                    connection Hamlib's rigctld serves: on OmniRig, TCI or the Icom network client
                    the driver answering is not Hamlib's, so the sentence would not be true there
                    (the radio loop's CW error makes the same split). */}
                {(form.cwKeyer ?? 'cat') === 'cat' &&
                  !['omnirig', 'tci', 'icomlan'].includes(form.rigConn ?? 'serial') &&
                  catCwNoMorseModels.includes(form.rigModel) && (
                  <span className="settings-warn" role="status">
                    ⚠ <T k="settings.cw.keyer.noMorse" tags={{ b: <strong /> }} />
                  </span>
                )}
                {/* A FLEX OVER SMARTSDR CAT (model 2036) HAS NO DOCUMENTED CW STOP: Esc stops Nexus,
                    and the radio may finish the word it was handed (IL QSO Party). Its WinKeyer
                    port and Nexus's own Flex client both have one. Not shown when that client
                    carries the radio, which keys CW through CWX. */}
                {(form.cwKeyer ?? 'cat') === 'cat' && form.rigModel === 2036 && !form.flexNativeCat && (
                  <span className="settings-hint" role="note">
                    <T k="settings.cw.keyer.flexCatStop" tags={{ b: <strong /> }} />
                  </span>
                )}
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.pitch.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min="300"
                  max="1200"
                  step="10"
                  inputMode="numeric"
                  value={form.cwPitchHz}
                  onChange={(e) => updateNum('cwPitchHz', Number(e.target.value))}
                />
                <span className="settings-hint">{t('settings.cw.pitch.hint')}</span>
              </label>
              {/* CW SPEED MATCH: its switch is also in the CW contest strip, which saves it alone;
                  this form saves it with the rest. The min/max live only here. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.speedMatch.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={!!form.cwSpeedMatch}
                    onChange={(e) => updateBool('cwSpeedMatch', e.target.checked)}
                    aria-label={t('settings.cw.speedMatch.label')}
                  />
                  <span className="settings-hint">{t('settings.cw.speedMatch.hint')}</span>
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.speedMatch.min.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min="5"
                  max="50"
                  inputMode="numeric"
                  value={form.cwSpeedMatchMin ?? 15}
                  onChange={(e) => updateNum('cwSpeedMatchMin', Number(e.target.value))}
                />
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.cw.speedMatch.max.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min="5"
                  max="50"
                  inputMode="numeric"
                  value={form.cwSpeedMatchMax ?? 35}
                  onChange={(e) => updateNum('cwSpeedMatchMax', Number(e.target.value))}
                />
              </label>
              {/* REVERSE CW — a preference, not a band rule (operator 2026-09-11, reversing the
                  2026-07-24 band-aware ruling). Nexus used to command CWR below 10 MHz by itself;
                  it does not any more, because CW/CWR name no sideband: Yaesu's CW-L is the LSB
                  side, but a factory-default Icom's CW-R is the UPPER side ("CW Normal Side
                  (Default: LSB)"), so the rule handed an IC-7300 the exact opposite of its intent.
                  Plain on/off with NO band term, because the operator's preference is reverse on
                  every band — a band term here would be the old ruling wearing a new name.
                  Shown for the rig-shaped keyers only: the soundcard keyer never enters the rig's
                  CW mode, so there is no BFO side for this to select. */}
              {(form.cwKeyer ?? 'cat') !== 'soundcard' && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.cw.reverse.label')}</span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={!!form.cwReverse}
                      onChange={(e) => updateBool('cwReverse', e.target.checked)}
                      aria-label={t('settings.cw.reverse.aria')}
                    />
                    <span className="settings-hint">
                      <T k="settings.cw.reverse.hint" tags={{ b: <strong /> }} />
                    </span>
                  </span>
                </label>
              )}
              {/* Gated on its own backend, exactly like the keyline port/line below. Shipped
                  unconditionally through 0.27, which made it the ONLY visible port box under
                  Keyer: an operator on the default `cat` backend filled it in, saved, and
                  nothing keyed — the box he could see belonged to a keyer he had not chosen. */}
              {form.cwKeyer === 'winkeyer' && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.cw.winkeyerPort.label')}</span>
                  <input disabled={locked('winkeyerPort')} data-setting="winkeyerPort"
                    className="settings-input"
                    type="text"
                    value={form.winkeyerPort}
                    placeholder={t('settings.cw.winkeyerPort.placeholder')}
                    onChange={(e) => update('winkeyerPort', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {setAtStation('winkeyerPort')}
                  <span className="settings-hint">{t('settings.cw.winkeyerPort.hint')}</span>
                </label>
              )}
              {form.cwKeyer === 'serial' && (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.cw.keyPort.label')}</span>
                    <input disabled={locked('cwKeyPort')} data-setting="cwKeyPort"
                      className="settings-input"
                      type="text"
                      value={form.cwKeyPort ?? ''}
                      placeholder={t('settings.cw.keyPort.placeholder')}
                      onChange={(e) => update('cwKeyPort', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {setAtStation('cwKeyPort')}
                    {/* "US Navigator" was listed here as an example through 0.27. The Timewave
                        Navigator keys through a K1EL WinKey micro, which ignores DTR/RTS
                        entirely — so this hint pointed a Navigator owner at the one backend
                        that cannot drive his hardware, and CW just never keyed. */}
                    <span className="settings-hint">
                      <T k="settings.cw.keyPort.hint" tags={{ b: <strong /> }} />
                    </span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.cw.keyLine.label')}</span>
                    <select disabled={locked('cwKeyLine')} data-setting="cwKeyLine"
                      className="settings-input"
                      value={form.cwKeyLine ?? 'dtr'}
                      onChange={(e) => update('cwKeyLine', e.target.value)}
                    >
                      <option value="dtr">{t('settings.cw.keyLine.dtr')}</option>
                      <option value="rts">{SERIAL_LINE_RTS}</option>
                    </select>
                    {setAtStation('cwKeyLine')}
                    <span className="settings-hint">{t('settings.cw.keyLine.hint')}</span>
                  </label>
                </>
              )}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.cw.idAfter73.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.cwIdAfter73 === true}
                    className={`toggle${form.cwIdAfter73 === true ? ' on' : ''}`}
                    onClick={() => updateBool('cwIdAfter73', form.cwIdAfter73 !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.cw.idAfter73.hint')}</span>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.cw.macros.title')}</span>
              <div className="settings-field cw-macro-editor">
                <span className="settings-label">{t('settings.cw.macros.label')}</span>
                {/* Named macro profiles — a rotating operator switches sets here (or in one
                    click from the CW cockpit bar). The grid below edits the ACTIVE profile. */}
                <div className="cw-macro-row">
                  <select
                    className="settings-input"
                    value={activeCwIdx}
                    onChange={(e) => selectCwProfile(Number(e.target.value))}
                    aria-label={t('settings.cw.macros.profiles.aria')}
                  >
                    {cwProfiles.map((p, i) => (
                      <option key={i} value={i}>
                        {p.name || t('settings.cw.macros.profiles.unnamed', { n: i + 1 })}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="settings-refresh" onClick={addCwProfile}>
                    {t('settings.cw.macros.profiles.add')}
                  </button>
                  <button type="button" className="settings-refresh" onClick={renameCwProfile}>
                    {t('settings.cw.macros.profiles.rename')}
                  </button>
                  <button
                    type="button"
                    className="settings-refresh danger"
                    onClick={deleteCwProfile}
                    disabled={cwProfiles.length <= 1}
                    title={
                      cwProfiles.length <= 1
                        ? t('settings.cw.macros.profiles.keepOne')
                        : t('settings.cw.macros.profiles.deleteTitle')
                    }
                  >
                    {t('settings.cw.macros.profiles.delete')}
                  </button>
                </div>
                {macroCountField('cwMacroCount')}
                {!activeCwMacros.length ? (
                  <div className="cw-macro-row">
                    {/* The macro tokens live INSIDE the entry — `{MYCALL}` and friends are
                        matched literally by the expander, and the catalog interpolates on
                        `{{double}}` braces precisely so they pass through untouched. */}
                    <span className="settings-hint">{t('settings.cw.macros.builtin.hint')}</span>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => setCwMacros(CW_MACRO_DEFAULTS.map((m) => ({ ...m })))}
                    >
                      {t('settings.cw.macros.customize')}
                    </button>
                  </div>
                ) : (
                  <>
                    {cwVisibleMacros(activeCwMacros, macroCount(form.macros.cwMacroCount)).map((m) => (
                      <div key={m.key} className="cw-macro-row">
                        <span className="cw-macro-key" title={CW_MACRO_ROLES[m.key] ?? ''}>
                          {macroKeyCaption(m.key) || macroSlotName(m.key)}
                        </span>
                        <span className="cw-macro-role">{CW_MACRO_ROLES[m.key] ?? ''}</span>
                        <input disabled={locked('macros')}
                          className="settings-input cw-macro-label"
                          type="text"
                          value={m.label}
                          onChange={(e) => updateCwMacro(m.key, 'label', e.target.value)}
                          aria-label={t('settings.cw.macros.row.label.aria', { key: macroSlotName(m.key) })}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <input disabled={locked('macros')}
                          className="settings-input cw-macro-text"
                          type="text"
                          value={m.text}
                          onChange={(e) => updateCwMacro(m.key, 'text', e.target.value)}
                          aria-label={t('settings.cw.macros.row.text.aria', { key: macroSlotName(m.key) })}
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </div>
                    ))}
                    <div className="cw-macro-row">
                      <span className="settings-hint">{t('settings.cw.macros.tokens.hint')}</span>
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={() => setCwMacros([])}
                      >
                        {t('settings.cw.macros.reset')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </fieldset>
          )}

          {/* ---- RTTY — keying backend + signal parameters (TX + RX demod both) ---- */}
          {tab === 'keyboard' && (
          <fieldset className="settings-section" id="settings-rtty" {...fold('rtty')} {...cards('rtty')}>
            <legend>{t('settings.rtty.legend')}</legend>
            {/* The settings this section keeps outside its named groups: one card, not one per field. */}
            <div className="settings-cardrun">
            {/* RTTY was the ONLY decode mode without an auto-arm — PSK, APRS and SSTV all arm on
                entering their view, and RTTY's decoder only ever started from the Arm RX button
                inside a hideable pane. That is very likely what the "RTTY is not decoding"
                reports were. Same opt-out shape as PSK's, default ON. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.rtty.rxAutoArm.label')}</span>
                <button disabled={locked('rttyRxAutoArm')}
                  type="button"
                  role="switch"
                  // ⚠️ `!== false`, not `!!` — the default is ON, so an absent key reads as on.
                  aria-checked={form.rttyRxAutoArm !== false}
                  className={`toggle${form.rttyRxAutoArm !== false ? ' on' : ''}`}
                  onClick={() => updateBool('rttyRxAutoArm', form.rttyRxAutoArm === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.rtty.rxAutoArm.hint')}</span>
            </div>
            {macroCountField('rttyMacroCount')}
            {/* Every over on its own line — default ON, so `!== false` like the auto-arm above.
                The engine applies it (`Engine::rtty_enqueue`), for every way an over is sent. */}
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.rtty.overNewlines.label')}</span>
                <button disabled={locked('rttyOverNewlines')}
                  type="button"
                  role="switch"
                  aria-checked={form.rttyOverNewlines !== false}
                  className={`toggle${form.rttyOverNewlines !== false ? ' on' : ''}`}
                  onClick={() => updateBool('rttyOverNewlines', form.rttyOverNewlines === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.rtty.overNewlines.hint')}</span>
            </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.rtty.keying.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.backend.label')}</span>
                <select disabled={locked('rttyBackend')} data-setting="rttyBackend"
                  className="settings-input"
                  value={form.rttyBackend ?? 'afsk'}
                  onChange={(e) => update('rttyBackend', e.target.value)}
                >
                  <option value="afsk">{t('settings.rtty.backend.afsk')}</option>
                  <option value="fsk">{t('settings.rtty.backend.fsk')}</option>
                </select>
                {setAtStation('rttyBackend')}
                {thisRadio()}
                <span className="settings-hint">
                  <T k="settings.rtty.backend.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              {form.rttyBackend !== 'fsk' && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.rtty.afskSideband.label')}</span>
                  <select
                    className="settings-input"
                    value={form.rttyAfskSideband === 'usb' ? 'usb' : 'lsb'}
                    onChange={(e) => update('rttyAfskSideband', e.target.value)}
                  >
                    <option value="lsb">{t('settings.rtty.afskSideband.lsb')}</option>
                    <option value="usb">{SIDEBAND_USB}</option>
                  </select>
                  <span className="settings-hint">{t('settings.rtty.afskSideband.hint')}</span>
                </label>
              )}
              {form.rttyBackend === 'fsk' && (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rtty.fskPort.label')}</span>
                    <input disabled={locked('rttyFskPort')} data-setting="rttyFskPort"
                      className="settings-input"
                      type="text"
                      value={form.rttyFskPort ?? ''}
                      placeholder={t('settings.rtty.fskPort.placeholder')}
                      onChange={(e) => update('rttyFskPort', e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {setAtStation('rttyFskPort')}
                    <span className="settings-hint">{t('settings.rtty.fskPort.hint')}</span>
                  </label>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.rtty.fskLine.label')}</span>
                    <select disabled={locked('rttyFskLine')} data-setting="rttyFskLine"
                      className="settings-input"
                      value={form.rttyFskLine ?? 'dtr'}
                      onChange={(e) => update('rttyFskLine', e.target.value)}
                    >
                      <option value="dtr">{t('settings.rtty.fskLine.dtr')}</option>
                      <option value="rts">{SERIAL_LINE_RTS}</option>
                    </select>
                    {setAtStation('rttyFskLine')}
                    <span className="settings-hint">{t('settings.rtty.fskLine.hint')}</span>
                  </label>
                </>
              )}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.rtty.signal.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.baud.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.rttyBaud ?? 45.45)}
                  onChange={(e) => updateNum('rttyBaud', Number(e.target.value))}
                >
                  <option value="45.45">{t('settings.rtty.baud.hf')}</option>
                  <option value="50">{t('settings.rtty.baud.eu')}</option>
                  <option value="75">{t('settings.rtty.baud.vhf')}</option>
                </select>
                <span className="settings-hint">{t('settings.rtty.baud.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.shift.label')}</span>
                {/* 425 and 850 are rows with nothing in them but the shift itself — no prose
                    to translate, so they stay written here. */}
                <select
                  className="settings-input"
                  value={String(form.rttyShiftHz ?? 170)}
                  onChange={(e) => updateNum('rttyShiftHz', Number(e.target.value))}
                >
                  <option value="170">{t('settings.rtty.shift.hf')}</option>
                  <option value="425">425</option>
                  <option value="850">850</option>
                </select>
                <span className="settings-hint">{t('settings.rtty.shift.hint')}</span>
              </label>
              {/* The saved tone pair, by its LOW tone: which of the two is mark swaps with the
                  sideband and Reverse, so a "mark" box would mean different tones on different
                  rigs. Offered on true FSK too — the decoder still listens on the pair. The
                  engine clamps the pair's centre into 300–3700 Hz, as a waterfall net is. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.lowTone.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={RTTY_LOW_TONE_HZ_MIN}
                  max={RTTY_LOW_TONE_HZ_MAX}
                  step={5}
                  value={lowToneText ?? String(validLowTone(form.rttyLowToneHz ?? RTTY_LOW_TONE_HZ_DEFAULT))}
                  onChange={(e) => {
                    // Cleared, junk or out of range: shown while typing, never stored — the form
                    // keeps the last valid tone, and leaving the box shows it again.
                    const raw = e.target.value
                    setLowToneText(raw)
                    const n = Number(raw)
                    if (raw.trim() !== '' && validLowTone(n) === n) updateNum('rttyLowToneHz', n)
                  }}
                  onBlur={() => setLowToneText(null)}
                />
                <span className="settings-hint">{t('settings.rtty.lowTone.hint')}</span>
              </label>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.rtty.reverse.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.rttyReverse === true}
                    className={`toggle${form.rttyReverse === true ? ' on' : ''}`}
                    onClick={() => updateBool('rttyReverse', form.rttyReverse !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.rtty.reverse.hint')}</span>
              </div>
            </div>
            {/* AUTO CALL (#304). The reporter asked for "cq, 15s rx, cq" and the cadence
                already existed — the RTTY cockpit's Auto call button — with its listen window
                welded shut at the sequencer's 30 s default. These two are that constant, opened
                up. They are an ADJUSTMENT, not a prerequisite: the boxes ship carrying the
                behaviour Auto call already had, so an operator who never comes here loses
                nothing, which is why neither is a placeholder over an empty field.

                The ranges are the ones `Settings::rtty_seq_config` clamps to, and the clamp is
                there as well as here because this form is not the only writer — a hand-edited
                settings.json and a Remote write-back reach the sequencer without passing a
                number box. Under 5 s the machine transmits over the reply it just asked for. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.rtty.autoCall.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.autoListen.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  min={RTTY_AUTO_LISTEN_SECS_MIN}
                  max={RTTY_AUTO_LISTEN_SECS_MAX}
                  step={1}
                  value={String(form.rttyAutoListenSecs ?? RTTY_AUTO_LISTEN_SECS_DEFAULT)}
                  onChange={(e) => updateNum('rttyAutoListenSecs', Number(e.target.value))}
                />
                <span className="settings-hint">
                  <T k="settings.rtty.autoListen.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.rtty.autoRepeats.label')}</span>
                <input disabled={locked('rttyAutoRepeats')} data-setting="rttyAutoRepeats"
                  className="settings-input"
                  type="number"
                  min={RTTY_AUTO_REPEATS_MIN}
                  max={RTTY_AUTO_REPEATS_MAX}
                  step={1}
                  value={String(form.rttyAutoRepeats ?? RTTY_AUTO_REPEATS_DEFAULT)}
                  onChange={(e) => updateNum('rttyAutoRepeats', Number(e.target.value))}
                />
                {setAtStation('rttyAutoRepeats')}
                <span className="settings-hint">
                  <T k="settings.rtty.autoRepeats.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
            </div>
          </fieldset>
          )}

          {/* ---- PSK — receive-only this phase (Keyboard Modes Phase 1). ONE deliberate
               setting: the auto-arm opt-out. PSK31 must work with ZERO configuration —
               open the screen, click a trace, read the text — so everything else
               (netted frequency, AFC, squelch) is cockpit/decoder state, not schema. ---- */}
          {tab === 'keyboard' && (
          <fieldset className="settings-section" id="settings-psk" {...fold('psk')} {...cards('psk')}>
            <legend>{t('settings.psk.legend')}</legend>
            {/* The settings this section keeps outside its named groups: one card, not one per field. */}
            <div className="settings-cardrun">
            <div className="settings-field">
              <label className="settings-toggle">
                <span className="settings-label">{t('settings.psk.rxAutoArm.label')}</span>
                <button disabled={locked('pskRxAutoArm')}
                  type="button"
                  role="switch"
                  // ⚠️ `!== false`, not `!!` — the default is ON, so an absent key reads as on.
                  aria-checked={form.pskRxAutoArm !== false}
                  className={`toggle${form.pskRxAutoArm !== false ? ' on' : ''}`}
                  onClick={() => updateBool('pskRxAutoArm', form.pskRxAutoArm === false)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
              <span className="settings-hint">{t('settings.psk.rxAutoArm.hint')}</span>
            </div>
            {macroCountField('pskMacroCount')}
            {/* JTTY — WSJT-X's keyboard mode, the Keyboard section's other modem, so its one
                setting lives in this section (placed here while the Digital tab was at its section ceiling). Its F Tol
                is kept too, but by the JTTY cockpit, its one writer — never by this form. */}
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.jtty.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.jtty.rxAutoArm.label')}</span>
                  <button disabled={locked('jttyRxAutoArm')}
                    type="button"
                    role="switch"
                    // `!== false`, as PSK's: the default is ON, so an absent key reads as on.
                    aria-checked={form.jttyRxAutoArm !== false}
                    className={`toggle${form.jttyRxAutoArm !== false ? ' on' : ''}`}
                    onClick={() => updateBool('jttyRxAutoArm', form.jttyRxAutoArm === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.jtty.rxAutoArm.hint')}</span>
              </div>
            </div>
          </fieldset>
          )}

          {/* ---- JS8 — the JS8Call-compatible keyboard mode (2026-09). What is here is what
               JS8Call keeps in its settings and Nexus cannot infer: the transmit speed, which
               speeds to decode at once, the heartbeat interval, the three automatic-origin
               switches (each is the SECOND act — nothing keys without the session TX latch
               too), the idle watchdog, and the INFO / STATUS / group texts. HB on/off is
               deliberately NOT here: it is session-only (the cockpit's HB chip) and never
               persists (spec G3). Speed names are the mode's own vocabulary (js8Vocab). ---- */}
          {tab === 'js8' && (
          <fieldset className="settings-section" id="settings-js8" {...fold('js8')} {...cards('js8')}>
            <legend>{t('settings.js8.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.receiving.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.speed.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.js8Speed ?? 1)}
                  onChange={(e) => updateNum('js8Speed', Number(e.target.value))}
                >
                  {JS8_SPEED_LIST.map((s) => (
                    <option key={s.key} value={s.idx} title={s.alias ?? undefined}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.js8.speed.hint')}</span>
              </label>
              <div className="settings-field">
                <span className="settings-label">{t('settings.js8.rxSpeeds.label')}</span>
                <div className="js8-rx-speeds">
                  {JS8_SPEED_LIST.map((s) => {
                    const bit = 1 << s.idx
                    const mask = form.js8RxSpeeds ?? JS8_ALL_SPEEDS_MASK
                    const on = (mask & bit) !== 0
                    return (
                      <label key={s.key} className="settings-toggle" title={s.alias ?? undefined}>
                        <span className="settings-label">{s.label}</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={on}
                          aria-label={s.label}
                          className={`toggle${on ? ' on' : ''}`}
                          onClick={() => updateNum('js8RxSpeeds', on ? mask & ~bit : mask | bit)}
                        >
                          <span className="toggle-knob" />
                        </button>
                      </label>
                    )
                  })}
                </div>
                <span className="settings-hint">{t('settings.js8.rxSpeeds.hint')}</span>
              </div>
              {/* JS8Call's "Remove callsigns from call activity after" (CallsignAging): 0,
                  "Disabled", to 1440 minutes (Configuration.ui:464-490). */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.callsignAgingMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1440}
                  value={String(form.js8CallsignAgingMin ?? 0)}
                  placeholder="0"
                  onChange={(e) => updateMinutes('js8CallsignAgingMin', e.target.value, 1440)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.callsignAgingMin.hint')}</span>
              </label>
              {/* JS8Call's "Remove messages from band activity after" (ActivityAging): 0,
                  "Disabled", to 1440 minutes, 2 by default (Configuration.ui:506-531). */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.activityAgingMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1440}
                  value={String(form.js8ActivityAgingMin ?? 2)}
                  placeholder="2"
                  onChange={(e) => updateMinutes('js8ActivityAgingMin', e.target.value, 1440)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.activityAgingMin.hint')}</span>
              </label>
            </div>

            {/* JS8Call's Settings ▸ Frequencies: the operator's own list, returning to the last
                frequency, and the band schedule (its own file). */}
            <Js8FrequencySettings
              form={form}
              onChange={(patch) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, ...patch } : prev))
              }}
            />

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.automatic.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.hbIntervalMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={String(form.js8HbIntervalMin ?? 0)}
                  placeholder="0"
                  onChange={(e) => updateMinutes('js8HbIntervalMin', e.target.value)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.hbIntervalMin.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.cqIntervalMin.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={String(form.js8CqIntervalMin ?? 0)}
                  placeholder="0"
                  onChange={(e) => updateMinutes('js8CqIntervalMin', e.target.value)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.js8.cqIntervalMin.hint')}</span>
              </label>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.hbAck.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.js8HbAck === true}
                    className={`toggle${form.js8HbAck === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8HbAck', form.js8HbAck !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.hbAck.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.hbAckDeny.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8HbAckDeny ?? []}
                  onText={(raw) => setJs8CallList('js8HbAckDeny', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.hbAckDeny.hint')}</span>
              </label>
              <Js8HeartbeatSettings form={form} update={updateBool} />
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.autoreply.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // ⚠️ `!== false`, not `!!` — the default is ON (G3), so an absent key reads as on.
                    aria-checked={form.js8Autoreply !== false}
                    className={`toggle${form.js8Autoreply !== false ? ' on' : ''}`}
                    onClick={() => updateBool('js8Autoreply', form.js8Autoreply === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.autoreply.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.autoreplyConfirmation.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // `!== false`: on by default, as JS8Call ships AutoreplyConfirmation.
                    aria-checked={form.js8AutoreplyConfirmation !== false}
                    className={`toggle${form.js8AutoreplyConfirmation !== false ? ' on' : ''}`}
                    onClick={() => updateBool('js8AutoreplyConfirmation', form.js8AutoreplyConfirmation === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.autoreplyConfirmation.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.autoreplyAllow.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8AutoreplyAllow ?? []}
                  onText={(raw) => setJs8CallList('js8AutoreplyAllow', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.autoreplyAllow.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.autoreplyDeny.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8AutoreplyDeny ?? []}
                  onText={(raw) => setJs8CallList('js8AutoreplyDeny', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.autoreplyDeny.hint')}</span>
              </label>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.relay.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // ⚠️ `!== false` — default ON (G3).
                    aria-checked={form.js8Relay !== false}
                    className={`toggle${form.js8Relay !== false ? ' on' : ''}`}
                    onClick={() => updateBool('js8Relay', form.js8Relay === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.relay.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.idleWatchdogMin.label')}</span>
                <input disabled={locked('js8IdleWatchdogMin')} data-setting="js8IdleWatchdogMin"
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={String(form.js8IdleWatchdogMin ?? 60)}
                  placeholder="60"
                  onChange={(e) => updateMinutes('js8IdleWatchdogMin', e.target.value)}
                  autoComplete="off"
                />
                {setAtStation('js8IdleWatchdogMin')}
                <span className="settings-hint">{t('settings.js8.idleWatchdogMin.hint')}</span>
              </label>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.station.title')}</span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.info.label')}</span>
                <input
                  className="settings-input"
                  value={form.js8Info ?? ''}
                  onChange={(e) => update('js8Info', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.info.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.status.label')}</span>
                <input
                  className="settings-input"
                  value={form.js8Status ?? ''}
                  onChange={(e) => update('js8Status', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.status.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.groups.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8Groups ?? []}
                  onText={(raw) => setJs8Groups(parseJs8Groups(raw))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.groups.hint')}</span>
              </label>
            </div>

            {/* Sending: two of JS8Call's transmit options, both off by default as there. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.sending.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.holdPtt.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.js8HoldPtt === true}
                    className={`toggle${form.js8HoldPtt === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8HoldPtt', form.js8HoldPtt !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.holdPtt.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.txOffsetWhileSending.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.js8TxOffsetWhileSending === true}
                    className={`toggle${form.js8TxOffsetWhileSending === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8TxOffsetWhileSending', form.js8TxOffsetWhileSending !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.txOffsetWhileSending.hint')}</span>
              </div>
              {/* JS8Call's Tx delay: its spin box's 0.1 to 0.5 s, 0.2 s by default. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.txDelay.label')}</span>
                <select
                  className="settings-input"
                  value={String(form.js8TxDelayMs ?? 200)}
                  onChange={(e) => updateNum('js8TxDelayMs', Number(e.target.value))}
                >
                  {[100, 200, 300, 400, 500].map((ms) => (
                    <option key={ms} value={String(ms)}>
                      {t('settings.js8.txDelay.option', { s: (ms / 1000).toFixed(1) })}
                    </option>
                  ))}
                </select>
                <span className="settings-hint">{t('settings.js8.txDelay.hint')}</span>
              </label>
            </div>
            <Js8ComposeSettings
              form={form}
              onChange={(patch) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, ...patch } : prev))
              }}
            />

            {/* JS8Call's SPOT block: spotting rides the PSK Reporter switch, as JS8Call's SPOT
                carries PSK Reporter and JS8NET together; these are the @APRSIS gateway, the
                inbound APRS-IS relay (it keys unattended, so it ships off) and the never-spot
                list. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.js8.spotting.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.spotAprs.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    // Off by default, though JS8Call ships it on: an absent key reads as off.
                    aria-checked={form.js8SpotAprs === true}
                    className={`toggle${form.js8SpotAprs === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8SpotAprs', form.js8SpotAprs !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.js8.spotAprs.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.js8.aprsRelay.label')}</span>
                  <button disabled={locked('js8AprsRelay')} data-setting="js8AprsRelay"
                    type="button"
                    role="switch"
                    aria-checked={form.js8AprsRelay === true}
                    className={`toggle${form.js8AprsRelay === true ? ' on' : ''}`}
                    onClick={() => updateBool('js8AprsRelay', form.js8AprsRelay !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {setAtStation('js8AprsRelay')}
                <span className="settings-hint">{t('settings.js8.aprsRelay.hint')}</span>
              </div>
              <label className="settings-field">
                <span className="settings-label">{t('settings.js8.spotNever.label')}</span>
                <ListInput
                  className="settings-input"
                  entries={form.js8SpotNever ?? []}
                  onText={(raw) => setJs8CallList('js8SpotNever', raw)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.js8.spotNever.hint')}</span>
              </label>
            </div>
            <Js8ListsSettings
              form={form}
              setList={setJs8Words}
              setMark={setJs8Mark}
              setSounds={setJs8Sounds}
              setReset={(on) => updateBool('js8ResetActivity', on)}
              pickSoundFile={pickJs8SoundFile}
              setSoundFile={setJs8SoundFile}
              outputs={audio.output}
              outputLabel={(d) => audioLabel(d, 'output')}
              setSoundDevice={(d) => update('js8SoundDevice', d)}
              locked={locked}
              setAtStation={setAtStation}
            />
            <Js8PaneStyleSettings
              form={form}
              theme={paintedTheme === 'light' ? 'light' : 'dark'}
              onChange={(js8PaneStyle) => {
                markDirty()
                setForm((prev) => (prev ? { ...prev, js8PaneStyle } : prev))
              }}
            />

            {/* JS8Call's API for programs on this computer: read-only, 127.0.0.1 only, both
                sides off by default (its own file says what keeps each promise). Never on the
                Remote page: the keys are withheld from Remote's settings projection, so the page
                could only show a guess. */}
            <Js8ApiSettings form={form} onSwitch={updateBool} onPort={updateNum} locked={locked} setAtStation={setAtStation} />
          </fieldset>
          )}

          {/* ---- SSTV — what the SSTV screen starts on, and the ISS pass auto-arm. The ISS
               switch used to live in Rig & CAT, where nothing about it is a rig model, port,
               baud, framing or keying; it is here now, beside the rest of SSTV. ---- */}
          {tab === 'sstv' && (
          <fieldset className="settings-section" id="settings-sstv" {...fold('sstv')} {...cards('sstv')}>
            <legend>{t('settings.sstv.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.sstv.receiving.title')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.rxAutoArm.label')}</span>
                  <button disabled={locked('sstvRxAutoArm')}
                    type="button"
                    role="switch"
                    // ⚠️ `!== false`, not `!!` — the default is ON, so an absent key reads as on.
                    aria-checked={form.sstvRxAutoArm !== false}
                    className={`toggle${form.sstvRxAutoArm !== false ? ' on' : ''}`}
                    onClick={() => updateBool('sstvRxAutoArm', form.sstvRxAutoArm === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.sstv.rxAutoArm.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.tuneOnOpen.label')}</span>
                  <button disabled={locked('sstvTuneOnOpen')}
                    type="button"
                    role="switch"
                    aria-checked={form.sstvTuneOnOpen === true}
                    className={`toggle${form.sstvTuneOnOpen === true ? ' on' : ''}`}
                    onClick={() => updateBool('sstvTuneOnOpen', form.sstvTuneOnOpen !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.sstv.tuneOnOpen.hint', { freq: SSTV_20M_MHZ.toFixed(3), band: SSTV_20M_BAND })}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.issAutoArm.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.issSstvAutoArm}
                    className={`toggle${form.issSstvAutoArm ? ' on' : ''}`}
                    onClick={() => updateBool('issSstvAutoArm', !form.issSstvAutoArm)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {/* The ISS downlink is a dial reading, so it is interpolated as a value and
                    never written inside the sentence (the invariant-token rule). */}
                <span className="settings-hint">
                  {t('settings.sstv.issAutoArm.hint', { freq: ISS_SSTV_MHZ.toFixed(3) })}
                </span>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.sstv.transmitting.title')}
              </span>
              <label className="settings-field">
                <span className="settings-label">{t('settings.sstv.txMode.label')}</span>
                <select
                  className="settings-input"
                  value={form.sstvDefaultTxMode ?? 'auto'}
                  onChange={(e) => update('sstvDefaultTxMode', e.target.value)}
                >
                  <option value="auto">{t('settings.sstv.txMode.auto')}</option>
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
                <span className="settings-hint">
                  <T k="settings.sstv.txMode.hint" tags={{ b: <strong /> }} />
                </span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.sstv.txPower.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    inputMode="numeric"
                    placeholder="—"
                    value={form.sstvTxPowerPct == null ? '' : String(form.sstvTxPowerPct)}
                    onChange={(e) => updateSstvTxPower(e.target.value)}
                    aria-label={t('settings.sstv.txPower.aria')}
                  />
                  <span>%</span>
                </span>
                <span className="settings-hint">{t('settings.sstv.txPower.hint')}</span>
              </label>
              {/* The FSK callsign burst. A TRANSMIT-PATH control, and it ships OFF: it
                  adds about a second of key-down to every picture, which an operator
                  running a long mode near their TX watchdog has a right not to be given
                  by an upgrade. It does not replace the callsign burned into the
                  picture — that is what the note below this group is about — it rides
                  alongside it, for the stations whose software reads the trailer. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.sstv.fskId.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    disabled={locked('sstvTxFskId')}
                    aria-checked={form.sstvTxFskId === true}
                    className={`toggle${form.sstvTxFskId === true ? ' on' : ''}`}
                    onClick={() => updateBool('sstvTxFskId', form.sstvTxFskId !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.sstv.fskId.hint', { seconds: FSK_ID_SECONDS_LABEL })}
                </span>
              </div>
            </div>
            {/* Not a control — the answer to the question this section otherwise invites. The
                plate is drawn in Rust before encoding so no webview path can bypass it, and its
                geometry is derived from the demodulator's own window lengths, not chosen. */}
            <p className="settings-note">
              {t('settings.sstv.callsignNote', { rule: SSTV_ID_RULE })}
            </p>
          </fieldset>
          )}

          {/* ---- APRS — the internet feed (APRS-IS) + the receive-only iGate. Lives HERE, beside
               the other per-mode settings, because that is where operators look for it: the first
               person to go hunting for these went to APRS, not to Integrations & Feeds. ---- */}
          {tab === 'aprs' && (
          <fieldset className="settings-section" id="settings-aprs" {...fold('aprs')} {...cards('aprs')}>
            <legend>{t('settings.aprs.legend')}</legend>
            {/* The RF side. ⚠️ NOTHING HERE MAY CARRY `disabled={!form.aprsIsEnabled}` — that is
                the internet feed's gate, and copying it down would put RF APRS behind an
                internet connection it does not need. */}
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.aprs.rf.title')}</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.channel.label')}</span>
                  <select
                    className="settings-input"
                    value={form.aprsChannelMhz == null ? '' : String(form.aprsChannelMhz)}
                    onChange={(e) => updateNullableNum('aprsChannelMhz', e.target.value, 0)}
                  >
                    {/* Naming the derived number is the whole mitigation for a table of
                        approximate bounding boxes: a wrong guess is visible, not silent. Both
                        readings are interpolated — a channel is a dial frequency and never
                        belongs inside a translatable sentence. */}
                    <option value="">
                      {form.mygrid
                        ? t('settings.aprs.channel.derived', {
                            freq: aprsChannelForGrid(form.mygrid).toFixed(3),
                          })
                        : t('settings.aprs.channel.default', {
                            freq: NORTH_AMERICA.toFixed(3),
                          })}
                    </option>
                    {APRS_FREQS.map(([f, region]) => (
                      <option key={f} value={String(f)}>
                        {f.toFixed(3)} · {region}
                      </option>
                    ))}
                    {/* A stored channel outside the list is kept as its own option rather than
                        silently dropped — the STANDARD_BAUDS precedent. */}
                    {form.aprsChannelMhz != null &&
                      !APRS_FREQS.some(([f]) => f === form.aprsChannelMhz) && (
                        <option value={String(form.aprsChannelMhz)}>
                          {t('settings.aprs.channel.custom', {
                            freq: form.aprsChannelMhz.toFixed(3),
                          })}
                        </option>
                      )}
                  </select>
                  <span className="settings-hint">
                    <T k="settings.aprs.channel.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.symbol.label')}</span>
                  <select
                    className="settings-input"
                    value={`${form.aprsSymbolTable ?? '/'}${form.aprsSymbolCode ?? '>'}`}
                    onChange={(e) => {
                      const v = e.target.value
                      update('aprsSymbolTable', v[0])
                      update('aprsSymbolCode', v[1])
                    }}
                  >
                    {BEACON_SYMBOLS.map(([table, code, label]) => (
                      <option key={`${table}${code}`} value={`${table}${code}`}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">{t('settings.aprs.symbol.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.comment.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    maxLength={43}
                    value={form.aprsComment ?? ''}
                    onChange={(e) => update('aprsComment', e.target.value)}
                    autoComplete="off"
                  />
                  <span className="settings-hint">{t('settings.aprs.comment.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.path.label')}</span>
                  <ListInput
                    className="settings-input"
                    type="text"
                    entries={form.aprsPath ?? []}
                    onText={(raw) =>
                      setAprsPath(
                        raw
                          .split(',')
                          .map((s) => s.trim().toUpperCase())
                          .filter(Boolean),
                      )
                    }
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    <T
                      k="settings.aprs.path.hint"
                      tags={{ code: <code /> }}
                      vals={{ path: APRS_EXAMPLES.path }}
                    />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.ssid.label')}</span>
                  <select
                    className="settings-input"
                    value={form.aprsSsid == null ? '' : String(form.aprsSsid)}
                    onChange={(e) => updateNullableNum('aprsSsid', e.target.value, 0)}
                  >
                    {/* '' = null = follow the callsign, exactly like the channel picker above.
                        NOT `updateNum` — a plain number cannot express "I have not chosen", and
                        writing 0 unconditionally would demote a station whose call is KD9TAW-9. */}
                    <option value="">{t('settings.aprs.ssid.fromCallsign')}</option>
                    {APRS_SSIDS.map(({ ssid, labelKey }) => (
                      <option key={ssid} value={String(ssid)}>
                        {ssid} — {t(labelKey)}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">
                    <T
                      k="settings.aprs.ssid.hint"
                      tags={{ b: <strong />, code: <code /> }}
                      vals={{ example: APRS_EXAMPLES.ssid }}
                    />
                  </span>
                </label>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">{t('settings.aprs.is.title')}</span>
              <div className="settings-grid">
                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.enabled.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.aprsIsEnabled}
                      className={`toggle${form.aprsIsEnabled ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsEnabled', !form.aprsIsEnabled)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.enabled.hint')}</span>
                </div>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.host.label')}</span>
                  <input
                    className="settings-input"
                    value={form.aprsIsHost ?? ''}
                    onChange={(e) => update('aprsIsHost', e.target.value)}
                    placeholder={APRS_EXAMPLES.isHost}
                    spellCheck={false}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">
                    <T
                      k="settings.aprs.is.host.hint"
                      tags={{ code: <code /> }}
                      vals={{ host: APRS_EXAMPLES.isHost }}
                    />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.port.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={1}
                    max={65535}
                    value={form.aprsIsPort ?? 14580}
                    onChange={(e) => updateNum('aprsIsPort', Number(e.target.value))}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">{t('settings.aprs.is.port.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.radius.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={0}
                    max={5000}
                    value={form.aprsIsRadiusKm ?? 150}
                    onChange={(e) => updateNum('aprsIsRadiusKm', Number(e.target.value))}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">{t('settings.aprs.is.radius.hint')}</span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.is.watchCalls.label')}</span>
                  <ListInput
                    className="settings-input"
                    entries={form.aprsIsWatchCalls ?? []}
                    onText={(raw) =>
                      setWatchCalls(
                        raw
                          .split(',')
                          .map((c) => c.trim().toUpperCase())
                          .filter(Boolean),
                      )
                    }
                    spellCheck={false}
                    disabled={!form.aprsIsEnabled}
                  />
                  <span className="settings-hint">{t('settings.aprs.is.watchCalls.hint')}</span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.weather.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.aprsIsWeather !== false}
                      className={`toggle${form.aprsIsWeather !== false ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsWeather', form.aprsIsWeather === false)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.weather.hint')}</span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.objects.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.aprsIsObjects !== false}
                      className={`toggle${form.aprsIsObjects !== false ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsObjects', form.aprsIsObjects === false)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.objects.hint')}</span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.messages.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.aprsIsMessages !== false}
                      className={`toggle${form.aprsIsMessages !== false ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsMessages', form.aprsIsMessages === false)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.aprs.is.messages.hint')}</span>
                </div>

                <label className="settings-field">
                  <span className="settings-label">{t('settings.aprs.stationTtl.label')}</span>
                  <input
                    className="settings-input"
                    type="number"
                    min={0}
                    max={1440}
                    value={form.aprsStationTtlMin ?? 60}
                    onChange={(e) => updateNum('aprsStationTtlMin', Number(e.target.value))}
                  />
                  <span className="settings-hint">{t('settings.aprs.stationTtl.hint')}</span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">{t('settings.aprs.is.uplink.label')}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.aprsIsUplink}
                      className={`toggle${form.aprsIsUplink ? ' on' : ''}`}
                      onClick={() => updateBool('aprsIsUplink', !form.aprsIsUplink)}
                      disabled={!form.aprsIsEnabled}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  {/* Two WHOLE sentences, not a stem and two tails: "Publishes under KD9TAW"
                      and "Publishes under your callsign" are different statements, and a
                      language that orders them differently cannot be served by a glued tail. */}
                  <span className="settings-hint">
                    {form.mycall ? (
                      <T
                        k="settings.aprs.is.uplink.hint.call"
                        tags={{ b: <strong /> }}
                        vals={{ call: form.mycall.toUpperCase() }}
                      />
                    ) : (
                      <T k="settings.aprs.is.uplink.hint.noCall" tags={{ b: <strong /> }} />
                    )}
                  </span>
                </div>
              </div>
            </div>
          </fieldset>
          )}

          {/* ---- Frequencies (working-frequency table overrides) ---- */}
          {tab === 'ft' && (
          <fieldset className="settings-section" id="settings-working-frequencies" {...fold('working-frequencies')}>
            <legend>{t('settings.workingFrequencies.legend')}</legend>
            <p className="settings-note">
              <T k="settings.workingFrequencies.note" tags={{ b: <strong /> }} />
            </p>

            <div className="settings-field">
              <span className="settings-label">
                {t('settings.workingFrequencies.stock.label')}
              </span>
              {/* Every dial reading below is DATA, formatted invariantly by `toFixed(6)`; the
                  band and mode cells print the table's own tokens. Only the three column
                  headings are words. */}
              <div className="freq-table">
                <div className="freq-row head">
                  <span className="freq-cell">{t('settings.workingFrequencies.stock.band')}</span>
                  <span className="freq-cell">{t('settings.workingFrequencies.stock.mode')}</span>
                  <span className="freq-cell">{t('settings.workingFrequencies.stock.dial')}</span>
                </div>
                {STOCK_WORKING_FREQUENCIES.map((r) => {
                  const ov = overrideByKey.get(`${r.band}|${r.mode}`)
                  return (
                    <div className="freq-row" key={`${r.band}-${r.mode}`}>
                      <span className="freq-cell mono">{r.band}</span>
                      <span className="freq-cell">{r.mode}</span>
                      {ov != null ? (
                        <span
                          className="freq-cell mono freq-override"
                          title={t('settings.workingFrequencies.stock.overrideTitle', {
                            mhz: r.mhz.toFixed(6),
                          })}
                        >
                          {ov.toFixed(6)}
                          <span className="freq-override-tag">
                            {t('settings.workingFrequencies.stock.overrideTag')}
                          </span>
                        </span>
                      ) : r.band === '60m' && r.mode === 'FT8' ? (
                        // #175: the 60 m button follows the licence country — the US channel for a
                        // US callsign, the worldwide WRC-15 dial for everyone else. Say both, rather
                        // than copy the engine's callsign rule into the UI where it could drift.
                        <span className="freq-cell mono">
                          {t('settings.workingFrequencies.stock.sixtyMetres', {
                            us: r.mhz.toFixed(6),
                            world: SIXTY_M_FT8_WORLDWIDE_MHZ.toFixed(6),
                          })}
                        </span>
                      ) : (
                        <span className="freq-cell mono">{r.mhz.toFixed(6)}</span>
                      )}
                    </div>
                  )
                })}
              </div>
              <span className="settings-hint">
                {t('settings.workingFrequencies.stock.hint')}
              </span>
            </div>

            <div className="settings-field">
              <span className="settings-label">
                {t('settings.workingFrequencies.overrides.label')}
              </span>
              {overrides.length === 0 && (
                <span className="settings-hint">
                  {t('settings.workingFrequencies.overrides.none')}
                </span>
              )}
              {overrides.map((o, i) => {
                const dup = dupKeys.has(`${o.band}|${o.mode}`)
                return (
                  <div className={`freq-edit-row${dup ? ' dup' : ''}`} key={i}>
                    <select
                      className="settings-input"
                      value={o.band}
                      aria-label={t('settings.workingFrequencies.overrides.band.aria', {
                        n: i + 1,
                      })}
                      onChange={(e) => updateOverride(i, { band: e.target.value })}
                    >
                      {FREQ_BANDS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    <select
                      className="settings-input"
                      value={o.mode}
                      aria-label={t('settings.workingFrequencies.overrides.mode.aria', {
                        n: i + 1,
                      })}
                      onChange={(e) => updateOverride(i, { mode: e.target.value })}
                    >
                      {FREQ_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <input
                      className="settings-input"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.0001"
                      aria-label={t('settings.workingFrequencies.overrides.mhz.aria', {
                        n: i + 1,
                      })}
                      value={mhzDraft && mhzDraft.idx === i ? mhzDraft.text : o.mhz.toFixed(6)}
                      onChange={(e) => {
                        setMhzDraft({ idx: i, text: e.target.value })
                        commitMhz(i, e.target.value)
                      }}
                      onBlur={() => setMhzDraft(null)}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => removeOverride(i)}
                      aria-label={t('settings.workingFrequencies.overrides.remove.aria', {
                        band: o.band,
                        mode: o.mode,
                      })}
                      title={t('settings.workingFrequencies.overrides.remove.title')}
                    >
                      ✕
                    </button>
                    {dup && (
                      <span className="freq-dup-tag">
                        {t('settings.workingFrequencies.overrides.duplicate')}
                      </span>
                    )}
                  </div>
                )
              })}
              <div className="settings-input-row freq-actions">
                <button type="button" className="settings-refresh" onClick={addOverride}>
                  {t('settings.workingFrequencies.overrides.add')}
                </button>
                <button
                  type="button"
                  className="settings-refresh"
                  onClick={resetOverrides}
                  disabled={overrides.length === 0}
                >
                  {t('settings.workingFrequencies.overrides.reset')}
                </button>
              </div>
              <span className="settings-hint">
                {t('settings.workingFrequencies.overrides.hint')}
              </span>
            </div>
          </fieldset>
          )}

          {/* ---- Alerts ---- */}
          {tab === 'spots' && (
          <>
          {/* MIGRATED to the string catalog (i18n/hardcoded-strings.test.ts) with the Spots
              and alert panels this section configures, so the wording matches on both sides.
              The <select> VALUES are persisted tokens and stay here. The rest of this file is
              NOT migrated — see the guard's scope note. */}
          <fieldset className="settings-section" id="settings-pounce" {...fold('pounce')}>
            <legend>{t('settings.pounce.legend')}</legend>
            <p className="settings-note">
              <T k="settings.pounce.note" tags={{ em: <em /> }} />
            </p>
            <label className="settings-field">
              <span className="settings-label">{t('settings.pounce.threshold.label')}</span>
              <select
                className="settings-input"
                value={form.pounceThreshold ?? 'off'}
                onChange={(e) => update('pounceThreshold', e.target.value as never)}
              >
                <option value="off">{t('settings.pounce.threshold.off')}</option>
                <option value="atno">{t('settings.pounce.threshold.atno')}</option>
                <option value="atnoOrZone">{t('settings.pounce.threshold.atnoOrZone')}</option>
                <option value="atnoZoneOrState">{t('settings.pounce.threshold.atnoZoneOrState')}</option>
              </select>
            </label>
          </fieldset>

          </>
          )}

          {/* Accessibility rides with the other display + presentation prefs, not with the spot
              feeds. It sat on Spots & Alerts only because the earcons happen to fire on decode
              alerts; the settings themselves are about how the app SPEAKS and is read, which is
              what an operator opens Appearance for. Reunited with UI scale and density. */}
          {tab === 'appearance' && (
          <>
          {/* MIGRATED to the string catalog (i18n/hardcoded-strings.test.ts) with the rest of
              the Appearance tab. The <select> VALUES are persisted tokens and stay here. */}
          <fieldset className="settings-section" id="settings-accessibility" {...fold('accessibility')}>
            <legend>{t('settings.accessibility.legend')}</legend>
            <p className="settings-note">{t('settings.accessibility.note')}</p>
            <div className="settings-grid">
              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">
                    {t('settings.accessibility.announce.label')}
                  </span>
                  <select
                    className="settings-input"
                    value={form.announceVerbosity ?? 'needed'}
                    onChange={(e) => update('announceVerbosity', e.target.value)}
                  >
                    <option value="off">{t('settings.accessibility.announce.off')}</option>
                    <option value="needed">{t('settings.accessibility.announce.needed')}</option>
                    <option value="all">{t('settings.accessibility.announce.all')}</option>
                  </select>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.announce.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.txRxEarcon.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundTxState ?? false}
                    className={`toggle${form.soundTxState ? ' on' : ''}`}
                    onClick={() => updateBool('soundTxState', !form.soundTxState)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.txRxEarcon.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.decodeTick.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundDecodeTick ?? false}
                    className={`toggle${form.soundDecodeTick ? ' on' : ''}`}
                    onClick={() => updateBool('soundDecodeTick', !form.soundDecodeTick)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.decodeTick.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.cwTurnSound.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundCwTurn ?? false}
                    className={`toggle${form.soundCwTurn ? ' on' : ''}`}
                    onClick={() => updateBool('soundCwTurn', !form.soundCwTurn)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.cwTurnSound.hint')}
                </span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.accessibility.logPromptSound.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.soundLogPrompt ?? false}
                    className={`toggle${form.soundLogPrompt ? ' on' : ''}`}
                    onClick={() => updateBool('soundLogPrompt', !form.soundLogPrompt)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.accessibility.logPromptSound.hint')}
                </span>
              </div>
            </div>
          </fieldset>
          </>
          )}

          {tab === 'spots' && (
          <>
          {/* MIGRATED to the string catalog — see the note on the Pounce section above. The
              band-scope <option> VALUES are persisted tokens; the four labels are one shared
              vocabulary because the same four choices mean the same thing on all three. */}
          <fieldset className="settings-section" id="settings-alerts" {...fold('alerts')}>
            <legend>{t('settings.alerts.legend')}</legend>
            <div className="settings-grid">
              {/* #391: the corner's pop-ups. ON unless the file says false, so an old settings
                  file keeps them; what still pops up with them off is `popsUpWhenOff` (toast.ts). */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.popups.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.popupNotifications !== false}
                    className={`toggle${form.popupNotifications !== false ? ' on' : ''}`}
                    onClick={() => updateBool('popupNotifications', form.popupNotifications === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.popups.hint')}</span>
              </div>

              {/* #321: how long a pop-up stays, at least. 0 (the default, and what an old settings
                  file reads as) is each pop-up's own time; a value only lengthens (toast.ts). */}
              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.popupDwell.label')}</span>
                  <select
                    className="settings-input"
                    value={String(form.popupMinSecs ?? 0)}
                    aria-label={t('settings.alerts.popupDwell.label')}
                    onChange={(e) => updateNum('popupMinSecs', Number(e.target.value))}
                  >
                    {/* The <option> VALUES are the persisted seconds; only the labels are prose. */}
                    <option value="0">{t('settings.alerts.popupDwell.own')}</option>
                    {[10, 20, 30, 60].map((secs) => (
                      <option key={secs} value={String(secs)}>
                        {t('settings.alerts.popupDwell.secs', { secs })}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="settings-hint">{t('settings.alerts.popupDwell.hint')}</span>
              </div>

              {/* #445: which corner they stand in. A stored corner this build does not know shows
                  (and saves) as bottom right, where they always stood (`popupCornerOf`). */}
              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.popupCorner.label')}</span>
                  <select
                    className="settings-input"
                    value={popupCornerOf(form.popupCorner)}
                    aria-label={t('settings.alerts.popupCorner.label')}
                    onChange={(e) => update('popupCorner', popupCornerOf(e.target.value))}
                  >
                    {/* The <option> VALUES are the persisted corners; only the labels are prose. */}
                    <option value="bottom-right">{t('settings.alerts.popupCorner.bottomRight')}</option>
                    <option value="bottom-left">{t('settings.alerts.popupCorner.bottomLeft')}</option>
                    <option value="top-right">{t('settings.alerts.popupCorner.topRight')}</option>
                    <option value="top-left">{t('settings.alerts.popupCorner.topLeft')}</option>
                  </select>
                </label>
                <span className="settings-hint">{t('settings.alerts.popupCorner.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.myCall.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.alertMyCall}
                    className={`toggle${form.alertMyCall ? ' on' : ''}`}
                    onClick={() => updateBool('alertMyCall', !form.alertMyCall)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.myCall.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.confirmTier.label')}</span>
                  <button disabled={locked('alertConfirmTier')}
                    type="button"
                    role="switch"
                    aria-checked={form.alertConfirmTier !== false}
                    className={`toggle${form.alertConfirmTier !== false ? ' on' : ''}`}
                    onClick={() => updateBool('alertConfirmTier', form.alertConfirmTier === false)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.confirmTier.hint')}</span>
              </div>

              {/* The Needed board's opt-in WPX and WAE chips (operator ruling 2026-10-25): off as they
                  ship, since almost every station is an unworked WPX prefix. Chips only, no alert. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.wpxNeeds.label')}</span>
                  <button disabled={locked('showWpxNeeds')}
                    type="button"
                    role="switch"
                    aria-checked={form.showWpxNeeds === true}
                    className={`toggle${form.showWpxNeeds === true ? ' on' : ''}`}
                    onClick={() => updateBool('showWpxNeeds', form.showWpxNeeds !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.wpxNeeds.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.waeNeeds.label')}</span>
                  <button disabled={locked('showWaeNeeds')}
                    type="button"
                    role="switch"
                    aria-checked={form.showWaeNeeds === true}
                    className={`toggle${form.showWaeNeeds === true ? ' on' : ''}`}
                    onClick={() => updateBool('showWaeNeeds', form.showWaeNeeds !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.waeNeeds.hint')}</span>
              </div>

              {/* The county chip (USA-CA), off as it ships: where a station is comes from the callbook
                  answers already kept, never a lookup made for the board. Chip only, no alert. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.countyNeeds.label')}</span>
                  <button disabled={locked('showCountyNeeds')}
                    type="button"
                    role="switch"
                    aria-checked={form.showCountyNeeds === true}
                    className={`toggle${form.showCountyNeeds === true ? ' on' : ''}`}
                    onClick={() => updateBool('showCountyNeeds', form.showCountyNeeds !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.countyNeeds.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.cq.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.alertCq}
                    className={`toggle${form.alertCq ? ' on' : ''}`}
                    onClick={() => updateBool('alertCq', !form.alertCq)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.cq.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">
                    {t('settings.alerts.potaNewActivation.label')}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.potaNewActivationAlert === true}
                    className={`toggle${form.potaNewActivationAlert === true ? ' on' : ''}`}
                    onClick={() =>
                      updateBool('potaNewActivationAlert', form.potaNewActivationAlert !== true)
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  {t('settings.alerts.potaNewActivation.hint')}
                </span>
              </div>

              {/* The decode alert for a new DXCC, a new grid or a rare grid: its sound and its
                  pop-up (decided at the station, `needed_alert.rs`), on the band the radio is on. Its own
                  switch, and `alertNew` is the only key it writes. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.alerts.newAlerts.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.alertNew}
                    className={`toggle${form.alertNew ? ' on' : ''}`}
                    onClick={() => updateBool('alertNew', !form.alertNew)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.alerts.newAlerts.hint')}</span>
              </div>

              {/* Per-type band scopes, one stored choice each. The Needed boards and the need
                  icons follow them, judging each need on its own band (`needScopeOk`,
                  features/needs.ts); the alert above follows them on the band the radio is on.
                  VHF+ = 6 m and up. Each menu shows and writes its own key and nothing else:
                  they once read Off while the alert was off, though the boards went on following
                  the stored choices, and picking one from there wrote Off into the other two. */}
              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.dxcc.label')}</span>
                  <select
                    className="settings-input"
                    value={form.alertDxccBands ?? 'all'}
                    aria-label={t('settings.alerts.dxcc.aria')}
                    onChange={(e) => update('alertDxccBands', e.target.value)}
                  >
                    <option value="off">{t('settings.alerts.scope.off')}</option>
                    <option value="hf">{t('settings.alerts.scope.hf')}</option>
                    <option value="vhf">{t('settings.alerts.scope.vhf')}</option>
                    <option value="all">{t('settings.alerts.scope.all')}</option>
                  </select>
                </label>
                <span className="settings-hint">{t('settings.alerts.dxcc.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.grid.label')}</span>
                  <select
                    className="settings-input"
                    value={form.alertGridBands ?? 'vhf'}
                    aria-label={t('settings.alerts.grid.aria')}
                    onChange={(e) => update('alertGridBands', e.target.value)}
                  >
                    <option value="off">{t('settings.alerts.scope.off')}</option>
                    <option value="hf">{t('settings.alerts.scope.hf')}</option>
                    <option value="vhf">{t('settings.alerts.scope.vhf')}</option>
                    <option value="all">{t('settings.alerts.scope.all')}</option>
                  </select>
                </label>
                <span className="settings-hint">{t('settings.alerts.grid.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-inline-label">
                  <span className="settings-label">{t('settings.alerts.rareGrid.label')}</span>
                  <select
                    className="settings-input"
                    value={form.alertRareGridBands ?? 'vhf'}
                    aria-label={t('settings.alerts.rareGrid.aria')}
                    onChange={(e) => update('alertRareGridBands', e.target.value)}
                  >
                    <option value="off">{t('settings.alerts.scope.off')}</option>
                    <option value="hf">{t('settings.alerts.scope.hf')}</option>
                    <option value="vhf">{t('settings.alerts.scope.vhf')}</option>
                    <option value="all">{t('settings.alerts.scope.all')}</option>
                  </select>
                </label>
                <span className="settings-hint">{t('settings.alerts.rareGrid.hint')}</span>
              </div>

              {/* WHERE, not which band (#174). Nothing ticked = every continent and every
                  country alerts, which is exactly what this panel did before the setting
                  existed — so an operator who never opens it notices nothing. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.alerts.geo.label')}</span>
                {CONTINENT_CODES.map((code) => (
                  <label className="settings-check" key={code}>
                    <input
                      type="checkbox"
                      checked={(form.alertContinents ?? []).includes(code)}
                      onChange={() => toggleAlertContinent(code)}
                    />
                    <span>{`${continentName(code)} (${code})`}</span>
                  </label>
                ))}
                <span className="settings-hint">{t('settings.alerts.geo.hint')}</span>
              </div>

              <div className="settings-field">
                <label>
                  <span className="settings-label">{t('settings.alerts.geo.entities.label')}</span>
                  <input
                    className="settings-input"
                    type="text"
                    value={alertEntityFilter}
                    placeholder={t('settings.alerts.geo.entities.placeholder')}
                    onChange={(e) => setAlertEntityFilter(e.target.value)}
                  />
                </label>
                {/* Real <option>s, not a datalist — see the `alertEntityFilter` note. Choosing
                    one adds it and clears the filter, so several can be added in a row. */}
                {alertEntityFilter.trim() !== '' && (
                  <select
                    className="settings-input"
                    size={6}
                    value=""
                    aria-label={t('settings.alerts.geo.entities.aria')}
                    onChange={(e) => {
                      if (!e.target.value) return
                      toggleAlertEntity(e.target.value)
                      setAlertEntityFilter('')
                    }}
                  >
                    {alertEntityMatches.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                )}
                {/* The chosen set, always visible and each one click from gone. A scope whose
                    members are only visible while searching is how "why am I not hearing X"
                    becomes unanswerable. Unticking removes. */}
                {(form.alertEntities ?? []).map((n) => (
                  <label className="settings-check" key={n}>
                    <input
                      type="checkbox"
                      checked
                      onChange={() => toggleAlertEntity(n)}
                    />
                    <span>{n}</span>
                  </label>
                ))}
                <span className="settings-hint">{t('settings.alerts.geo.entities.hint')}</span>
              </div>

            </div>
            <div className="settings-watchlist-block">
              <span className="settings-label">{t('settings.alerts.watchlist.label')}</span>
              <WatchlistPanel />
            </div>
          </fieldset>

          {/* #637: how the alert sounds and the cues play, in one place: the volume of them all,
              whether each alert beeps with its pop-up, and a tone per sound. Whether a sound is on
              at all stays with its own switch, in Alerts above and in Accessibility. Every control
              reads a settings file without its key as the sounds always were (`setAlertSounds`). */}
          <fieldset className="settings-section" id="settings-alert-sounds" {...fold('alert-sounds')}>
            <legend>{t('settings.sounds.legend')}</legend>
            <p className="settings-note">{t('settings.sounds.note')}</p>
            <SoundsOffNote />
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">
                  {t('settings.sounds.volume.label')}{' '}
                  <span className="settings-value">{soundVolumePctOf(form.soundVolumePct)}%</span>
                </span>
                <input
                  className="settings-slider"
                  type="range"
                  min="0"
                  max={String(SOUND_VOLUME_MAX_PCT)}
                  step="5"
                  value={String(soundVolumePctOf(form.soundVolumePct))}
                  onChange={(e) => updateNum('soundVolumePct', Number(e.target.value))}
                  aria-label={t('settings.sounds.volume.aria')}
                />
                <span className="settings-hint">{t('settings.sounds.volume.hint')}</span>
              </label>

              {SOUND_BEEP_SWITCHES.map(({ key, sound }) => (
                <div className="settings-field" key={key}>
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.sounds.beep.label', { sound: soundName(sound) })}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form[key] !== false}
                      className={`toggle${form[key] !== false ? ' on' : ''}`}
                      onClick={() => updateBool(key, form[key] === false)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                </div>
              ))}

              {/* The <option> VALUES are the persisted tones; only the labels are prose. Standard
                  is stored as no entry, so a file that never chose a tone stays as it was. */}
              {SOUND_IDS.map((sound) => {
                const label = t('settings.sounds.tone.label', { sound: soundName(sound) })
                return (
                  <div className="settings-field" key={sound}>
                    <label className="settings-inline-label">
                      <span className="settings-label">{label}</span>
                      <select
                        className="settings-input"
                        value={soundToneOf(form.soundTones?.[sound])}
                        aria-label={label}
                        onChange={(e) => updateSoundTone(sound, soundToneOf(e.target.value))}
                      >
                        {SOUND_TONES.map((tone) => (
                          <option key={tone} value={tone}>
                            {toneName(tone)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )
              })}
            </div>
          </fieldset>
          </>
          )}

          {/* ---- Logbook: the logbook's own settings (operator, 2026-10-25) ----
              Every control here kept its setting when it moved, so a stored choice is untouched:
              the display rows came from Appearance, the deleted-contact retention from Config ▸
              Data & log folder, the callbook lookups out of Confirmations, and worked-before and the
              three reference lists from Logging & Connectors. */}
          {tab === 'logbook' && (
          <>
          <fieldset className="settings-section" id="settings-logbook-display" {...fold('logbook-display')}>
            <legend>{t('settings.logbookDisplay.legend')}</legend>
            <div className="settings-grid settings-grid--lone">
              <div className="settings-field">
                <span className="settings-label">{t('settings.workspace.logbookColumns.label')}</span>
                <span className="settings-input-row">
                  <button
                    type="button"
                    className="settings-test-btn"
                    onClick={resetLogbookColumns}
                    disabled={!form.logbookColumns}
                  >
                    {t('settings.workspace.logbookColumns.reset')}
                  </button>
                  <span className="settings-hint">{t('settings.workspace.logbookColumns.hint')}</span>
                </span>
              </div>
              {/* The station card on hover (features/callCardHover): off by default, per operator,
                  in every window. A click or Enter on a call opens the card either way. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.workspace.callCardHover.label')}</span>
                <span className="settings-input-row">
                  <input
                    type="checkbox"
                    checked={callCardHover}
                    onChange={(e) => setCallCardHover(e.target.checked)}
                    aria-label={t('settings.workspace.callCardHover.aria')}
                  />
                  <span className="settings-hint">{t('settings.workspace.callCardHover.hint')}</span>
                </span>
              </label>
            </div>
          </fieldset>
          <fieldset className="settings-section" id="settings-log-line" {...fold('log-line')}>
            <legend>{t('settings.logLine.legend')}</legend>
            {/* The QSY wipe (features/qsyWipe): off by default, per operator, in every window. */}
            <label className="settings-field">
              <span className="settings-label">{t('settings.logLine.qsyWipe.label')}</span>
              <span className="settings-input-row">
                <input
                  type="checkbox"
                  checked={qsyWipe}
                  onChange={(e) => setQsyWipe(e.target.checked)}
                  aria-label={t('settings.logLine.qsyWipe.aria')}
                />
                <span className="settings-hint">{t('settings.logLine.qsyWipe.hint')}</span>
              </span>
            </label>
          </fieldset>
          <fieldset className="settings-section" id="settings-logbook-history" {...fold('logbook-history')}>
            <legend>{t('settings.logbookHistory.legend')}</legend>
            {/* How long the Logbook's history keeps a deleted contact whole (Recently deleted, the Undo
                of a delete, an import or a purge). Edits are kept for good. */}
            <label className="settings-field">
              <span className="settings-label">{t('settings.dataFolder.snapshots.label')}</span>
              <input
                className="settings-input"
                type="number"
                inputMode="numeric"
                min={0}
                value={form.historySnapshotDays ?? 90}
                onChange={(e) => {
                  // '' is back to the 90-day default; a typed value is whole days, never negative.
                  markDirty()
                  const n = e.target.value === '' ? 90 : Math.max(0, Math.trunc(Number(e.target.value)) || 0)
                  setForm((prev) => (prev ? { ...prev, historySnapshotDays: n } : prev))
                }}
                autoComplete="off"
              />
              <span className="settings-hint">{t('settings.dataFolder.snapshots.hint')}</span>
            </label>
          </fieldset>
          <fieldset className="settings-section" id="settings-callbook" {...fold('callbook')} {...cards('callbook')}>
            <legend>{t('settings.callbook.legend')}</legend>
            <div className="settings-featgroup">
              {/* ⚠️ Every featgroup title here is a service's own name and nothing else — invariant,
                  like a callsign. QRZ's callbook sign-in is here; its Logbook API key uploads, and
                  stays with the uploads in Services ▸ Confirmations. */}
              <span className="settings-featgroup-title">QRZ</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.qrzUsername}
                    placeholder={t('settings.confirmations.qrz.username.placeholder')}
                    onChange={(e) => update('qrzUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.qrz.username.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={qrzPw}
                      placeholder={t('settings.confirmations.qrz.password.placeholder')}
                      onChange={(e) => setQrzPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveQrzPassword}
                      disabled={!qrzPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetQrzPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T k="settings.confirmations.qrz.password.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">HamQTH</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.hamqth.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.hamqthUsername}
                    placeholder={t('settings.confirmations.hamqth.username.placeholder')}
                    onChange={(e) => update('hamqthUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    <T k="settings.confirmations.hamqth.username.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.hamqth.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={hamqthPw}
                      placeholder={t('settings.confirmations.hamqth.password.placeholder')}
                      onChange={(e) => setHamqthPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveHamqthPassword}
                      disabled={!hamqthPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetHamqthPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {t('settings.confirmations.hamqth.password.hint')}
                  </span>
                </label>
              </div>
              <p className="settings-hint">{t('settings.confirmations.hamqth.credit')}</p>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.confirmations.callbookCache.title')}
              </span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.callook.label')}
                  </span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={form.callookLookup ?? true}
                      onChange={(e) => updateBool('callookLookup', e.target.checked)}
                    />
                    <span className="settings-hint">
                      {t('settings.confirmations.callbookCache.callook.hint')}
                    </span>
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.days.label')}
                  </span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1}
                    max={3650}
                    value={form.callbookCacheDays ?? 30}
                    onChange={(e) =>
                      updateNum(
                        'callbookCacheDays',
                        Math.min(3650, Math.max(1, Math.round(Number(e.target.value)) || 30)),
                      )
                    }
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.callbookCache.days.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.pace.label')}
                  </span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1}
                    max={60}
                    value={form.callbookUpdatePaceSecs ?? 2}
                    onChange={(e) =>
                      updateNum(
                        'callbookUpdatePaceSecs',
                        Math.min(60, Math.max(1, Math.round(Number(e.target.value)) || 2)),
                      )
                    }
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.callbookCache.pace.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.cap.label')}
                  </span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1}
                    max={10000}
                    value={form.callbookUpdateDailyCap ?? 250}
                    onChange={(e) =>
                      updateNum(
                        'callbookUpdateDailyCap',
                        Math.min(10000, Math.max(1, Math.round(Number(e.target.value)) || 250)),
                      )
                    }
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.callbookCache.cap.hint')}
                  </span>
                </label>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.refresh.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input mono"
                      type="text"
                      value={refreshCall}
                      placeholder={t('settings.confirmations.callbookCache.refresh.placeholder')}
                      aria-label={t('settings.confirmations.callbookCache.refresh.label')}
                      onChange={(e) => setRefreshCall(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onRefreshCallbookCall}
                      disabled={!refreshCall.trim() || refreshingCall}
                    >
                      {t('settings.confirmations.callbookCache.refresh.action')}
                    </button>
                  </div>
                </div>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.callbookCache.clear.label')}
                  </span>
                  <div className="settings-input-row">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onClearCallbookCache}
                    >
                      {t('settings.confirmations.callbookCache.clear.action')}
                    </button>
                    {callbookCount !== null && (
                      <span className="settings-hint">
                        {t('settings.confirmations.callbookCache.count', { count: callbookCount })}
                      </span>
                    )}
                  </div>
                  <span className="settings-hint">
                    {t('settings.confirmations.callbookCache.clear.hint')}
                  </span>
                </div>
              </div>
            </div>
          </fieldset>
          <fieldset className="settings-section" id="settings-connections-b4" {...fold('connections-b4')}>
            <legend>{t('settings.b4.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.b4.matchMode.label')}</span>
                <button disabled={locked('b4MatchMode')}
                  type="button"
                  role="switch"
                  aria-checked={form.b4MatchMode ?? false}
                  className={`toggle${form.b4MatchMode ? ' on' : ''}`}
                  onClick={() => updateBool('b4MatchMode', !form.b4MatchMode)}
                >
                  <span className="toggle-knob" />
                </button>
                <span className="settings-hint">{t('settings.b4.matchMode.hint')}</span>
              </label>
            </div>
          </fieldset>
          <fieldset className="settings-section" id="settings-lotw-users" {...fold('lotw-users')}>
            <legend>{t('settings.lotwUsers.legend')}</legend>
            <div className="settings-field">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={lotwFetching}
                  onClick={() => {
                    setLotwFetching(true)
                    fetchLotwUsers()
                      .then((st) => {
                        setLotwUsers(st)
                        // The grouping is this call site's, not the catalog's — `t()` has no
                        // locale-aware number path (see the invariant-token rule).
                        pushToast(
                          t('settings.lotwUsers.fetch.done', {
                            count: st.count.toLocaleString(),
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) =>
                        pushToast(
                          t('settings.lotwUsers.fetch.failed', {
                            detail: e instanceof Error ? e.message : String(e),
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setLotwFetching(false))
                  }}
                >
                  {lotwFetching
                    ? t('settings.lotwUsers.fetch.busy')
                    : t('settings.lotwUsers.fetch.action')}
                </button>
                <span className="settings-hint">
                  {lotwUsers && lotwUsers.count > 0
                    ? t('settings.lotwUsers.status', {
                        count: lotwUsers.count.toLocaleString(),
                        date: displayUtcDay(new Date(lotwUsers.fetchedAt * 1000)),
                      })
                    : t('settings.lotwUsers.empty')}
                </span>
              </div>
              <label className="settings-label" htmlFor="lotw-max-age" style={{ marginTop: 8 }}>
                {t('settings.lotwUsers.maxAge.label')}
              </label>
              <input
                id="lotw-max-age"
                className="settings-input"
                type="number"
                min="30"
                max="3650"
                step="1"
                style={{ width: '7em' }}
                value={form.lotwMaxAgeDays ?? 365}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (!Number.isNaN(n)) updateNum('lotwMaxAgeDays', n)
                }}
              />
              <span className="settings-hint">{t('settings.lotwUsers.maxAge.hint')}</span>
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-callsign-state" {...fold('callsign-state')}>
            <legend>{t('settings.callsignState.legend')}</legend>
            <div className="settings-field">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={fccFetching}
                  onClick={() => {
                    setFccFetching(true)
                    fetchFccStates()
                      .then((st) => {
                        setFccStates(st)
                        pushToast(
                          t('settings.callsignState.update.done', {
                            count: st.count.toLocaleString(),
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) =>
                        pushToast(
                          t('settings.callsignState.update.failed', {
                            detail: e instanceof Error ? e.message : String(e),
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setFccFetching(false))
                  }}
                >
                  {fccFetching
                    ? t('settings.callsignState.update.busy')
                    : t('settings.callsignState.update.action')}
                </button>
                <span className="settings-hint">
                  {fccStates && fccStates.count > 0
                    ? t('settings.callsignState.status', {
                        count: fccStates.count.toLocaleString(),
                        date: displayUtcDay(new Date(fccStates.fetchedAt * 1000)),
                      })
                    : t('settings.callsignState.empty')}
                </span>
              </div>
              <span className="settings-hint">{t('settings.callsignState.hint')}</span>
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-country-file" {...fold('country-file')}>
            <legend>{t('settings.countryFile.legend')}</legend>
            <div className="settings-field">
              <div className="lotw-users-row">
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={ctyFetching}
                  onClick={() => {
                    setCtyFetching(true)
                    fetchCty()
                      .then((st) => {
                        setCtyStatus(st)
                        const pending =
                          st.installedVer !== '' && st.installedVer > st.activeVer
                        pushToast(
                          pending
                            ? t('settings.countryFile.update.done', {
                                ver: ctyVerDate(st.installedVer),
                              })
                            : t('settings.countryFile.update.current', {
                                ver: ctyVerDate(st.activeVer),
                              }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) =>
                        pushToast(
                          t('settings.countryFile.update.failed', {
                            detail: e instanceof Error ? e.message : String(e),
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setCtyFetching(false))
                  }}
                >
                  {ctyFetching
                    ? t('settings.countryFile.update.busy')
                    : t('settings.countryFile.update.action')}
                </button>
                <span className="settings-hint">
                  {ctyStatus === null
                    ? t('settings.countryFile.empty')
                    : ctyStatus.fetchedAt > 0
                      ? t('settings.countryFile.status', {
                          count: ctyStatus.count.toLocaleString(),
                          ver: ctyVerDate(ctyStatus.activeVer),
                          date: displayUtcDay(new Date(ctyStatus.fetchedAt * 1000)),
                        })
                      : t('settings.countryFile.statusBuiltIn', {
                          count: ctyStatus.count.toLocaleString(),
                          ver: ctyVerDate(ctyStatus.activeVer),
                        })}
                </span>
              </div>
              {ctyStatus !== null &&
                ctyStatus.installedVer !== '' &&
                ctyStatus.installedVer > ctyStatus.activeVer && (
                  <span className="settings-hint">
                    {t('settings.countryFile.pending', {
                      ver: ctyVerDate(ctyStatus.installedVer),
                    })}
                  </span>
                )}
              <span className="settings-hint">{t('settings.countryFile.hint')}</span>
            </div>
          </fieldset>
          {/* The IOTA island-group list: IOTA Ltd's, downloaded only with the operator's yes. */}
          <fieldset className="settings-section" id="settings-iota-list">
            <legend>{t('settings.iotaList.legend')}</legend>
            <IotaListSettings />
          </fieldset>
          </>
          )}

          {/* ---- Connections (connector status + log) — moved from Logbook & QSL ---- */}
          {/* Connections: in the status column from lg, first on the tab below it. Its anchor goes with it. */}
          {tab === 'services' && (
          <StatusSlot>
          <fieldset className="settings-section" id="settings-connections" {...fold('connections')}>
            <legend>{t('settings.connections.legend')}</legend>
            <div className="conn-status-grid">
              {creds.map((c) => {
                // The dot comes from the last ROUND TRIP, not from `stored` — see
                // settings/connHealth.ts. A stored secret proves only that a save took.
                // ⚠️ The state word and the "failed 10m ago …" line are that module's prose
                // and move with it; the connector name and identity are data.
                const state = connState(c)
                const dot = dotClass(state)
                const when = whenText(c, state)
                return (
                <div key={c.id} className="conn-status-row">
                  <span className={`conn-dot ${dot}`} aria-hidden="true" />
                  <span className="conn-name">{c.connector}</span>
                  <span className="conn-id">{c.identity || '—'}</span>
                  <span className={`conn-state ${dot}`}>{stateLabel(state)}</span>
                  {/* Before the Test button, which takes margin-left:auto — a span after it
                      would be shoved to the far edge of the row. */}
                  {when && (
                    <span className="conn-when" title={c.lastFailureDetail ?? ''}>
                      {when}
                    </span>
                  )}
                  {c.id === 'qrz-logbook' && (
                    <button
                      type="button"
                      className="settings-test-btn"
                      onClick={runQrzTest}
                      disabled={qrzTest.state === 'testing'}
                      title={t('settings.connections.qrz.test.title')}
                    >
                      {qrzTest.state === 'testing'
                        ? t('settings.connections.test.busy')
                        : t('settings.connections.qrz.test.action')}
                    </button>
                  )}
                  {SERVICE_TESTS[c.id] && (
                    <button
                      type="button"
                      className="settings-test-btn"
                      onClick={() => runSvcTest(c.id)}
                      disabled={svcTest[c.id]?.state === 'testing'}
                      title={t('settings.connections.service.test.title', { service: c.connector })}
                    >
                      {svcTest[c.id]?.state === 'testing'
                        ? t('settings.connections.test.busy')
                        : t('settings.connections.service.test.action')}
                    </button>
                  )}
                </div>
                )
              })}
            </div>
            {qrzTest.state !== 'idle' && qrzTest.state !== 'testing' && (
              <p className={`conn-test-result ${qrzTest.state}`}>
                {qrzTest.state === 'ok' ? (
                  t('settings.connections.qrz.test.ok', { detail: qrzTest.msg })
                ) : (
                  <T
                    k="settings.connections.qrz.test.fail"
                    tags={{ b: <strong /> }}
                    vals={{ detail: qrzTest.msg }}
                  />
                )}
              </p>
            )}
            {creds.map((c) => {
              const r = svcTest[c.id]
              if (!SERVICE_TESTS[c.id] || !r || r.state === 'idle' || r.state === 'testing') return null
              return (
                <p key={c.id} className={`conn-test-result ${r.state}`}>
                  {r.state === 'ok'
                    ? t('settings.connections.service.test.ok', { service: c.connector, detail: r.msg })
                    : t('settings.connections.service.test.fail', { service: c.connector, detail: r.msg })}
                </p>
              )
            })}
            <div className="conn-log">
              <div className="conn-log-head">
                <span>{t('settings.connections.log.title')}</span>
                <span className="settings-hint">{t('settings.connections.log.hint')}</span>
              </div>
              {connLog.length === 0 ? (
                // From a computer driving a station the log is never read (it stays at the station),
                // so empty there is not "no events yet".
                <p className="conn-log-empty">
                  {drivesAnotherStation()
                    ? t('settings.connections.log.atStation')
                    : watched
                      ? t('settings.connections.log.watched')
                      : t('settings.connections.log.empty')}
                </p>
              ) : (
                <ul className="conn-log-list">
                  {connLog.slice(0, 40).map((e, i) => (
                    <li key={`${e.tsUnix}-${i}`} className={`conn-ev ${e.level}`}>
                      <span className="conn-ev-time">
                        {new Date(e.tsUnix * 1000).toLocaleTimeString([], { hour12: false })}
                      </span>
                      <span className="conn-ev-name">{e.connector}</span>
                      <span className="conn-ev-msg">{e.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </fieldset>
          </StatusSlot>
          )}

          {/* ---- Network integrations ---- */}
          {tab === 'services' && (
          <fieldset className="settings-section" id="settings-integrations-feeds" {...fold('integrations-feeds')} {...cards('integrations-feeds')}>
            <legend>{t('settings.integrations.legend')}</legend>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.integrations.local.title')}
              </span>
              <div className="settings-grid">
                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.integrations.wsjtxUdp.hint')}</span>
                </div>

                <label className="settings-field">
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
                  <span className="settings-hint">{t('settings.integrations.udpAddr.hint')}</span>
                  {/* #498: a saved profile carries this address, so loading one replaces it. */}
                  <span className="settings-hint">
                    <T
                      k="settings.integrations.udpAddr.profiles"
                      tags={{
                        link: (
                          <button
                            type="button"
                            className="settings-linkbtn"
                            onClick={() => {
                              setTab('radio')
                              setOpenTarget('profiles')
                            }}
                          />
                        ),
                      }}
                    />
                  </span>
                </label>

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

                <div className="settings-field">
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
                  <span className="settings-hint">{t('settings.integrations.hrdLogging.hint')}</span>
                </div>

                <label className="settings-field">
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
                  <span className="settings-hint">{t('settings.integrations.hrdAddr.hint')}</span>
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
                </label>

                <label className="settings-field">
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
                  <span className="settings-hint">
                    {t('settings.integrations.companionAddr.hint')}
                  </span>
                </label>

                <div className="settings-field">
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
                  <span className="settings-hint">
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
                  </span>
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
                </div>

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
                <div className="settings-field">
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
                  <span className="settings-hint">
                    Records when each transmission keys and unkeys, and per-period decode counts. Leave
                    this OFF for normal operating — it is for a session where something is being
                    chased, and the extra volume shortens how far back the log reaches. The log
                    says at the top when it was on.
                  </span>
                </div>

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

                <div className="settings-field">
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
                  <span className="settings-hint">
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
                  </span>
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
                </div>

                <label className="settings-field">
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
                  <span className="settings-hint">{t('settings.integrations.saveWav.hint')}</span>
                </label>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.integrations.spotSources.title')}
              </span>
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

                <div className="settings-field">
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
                  <span className="settings-hint">
                    {t('settings.integrations.clusterSpots.hint')}
                  </span>
                </div>

                <SettingsClusterNodes
                  auto={form.clusterNodesAuto ?? true}
                  onAutoChange={(auto) => updateBool('clusterNodesAuto', auto)}
                  hosts={form.clusterHosts ?? []}
                  onHostsChange={mutateClusterHosts}
                  standings={clusterNodes}
                />
                <label className="settings-field">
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
                  <span className="settings-hint">
                    {t('settings.integrations.clusterSsid.hint')}
                  </span>
                </label>
              </div>
            </div>

            <div className="settings-featgroup">
              <span className="settings-featgroup-title">
                {t('settings.integrations.propagation.title')}
              </span>
              <div className="settings-grid">
                <div className="settings-field">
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
                  <span className="settings-hint">
                    {t('settings.integrations.openingWatch.hint')}
                  </span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.integrations.logSpaceWeather.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.logSpaceWeather}
                      className={`toggle${form.logSpaceWeather ? ' on' : ''}`}
                      onClick={() => updateBool('logSpaceWeather', !form.logSpaceWeather)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    {t('settings.integrations.logSpaceWeather.hint')}
                  </span>
                </div>

                <label className="settings-field">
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
                  <span className="settings-hint">
                    {t('settings.integrations.propEngine.hint')}
                  </span>
                </label>
              </div>
              <SettingsGroup
                id="antenna-gain"
                title={t('settings.antennaGain.title')}
                defaultOpen={false}
              >
                <div className="settings-field">
                  <span className="settings-label">{t('settings.antennaGain.label')}</span>
                  <div className="settings-inline-pair">
                    {(['antTxGainDbi', 'antRxGainDbi'] as const).map((k) => (
                      <input
                        key={k}
                        className="settings-input"
                        type="number"
                        step="0.5"
                        min="-10"
                        max="30"
                        inputMode="decimal"
                        aria-label={
                          k === 'antTxGainDbi'
                            ? t('settings.antennaGain.tx.aria')
                            : t('settings.antennaGain.rx.aria')
                        }
                        value={form[k] ?? 0}
                        onChange={(e) => {
                          const num = Number(e.target.value)
                          if (!Number.isNaN(num)) updateNum(k, num)
                        }}
                      />
                    ))}
                  </div>
                  <span className="settings-hint">{t('settings.antennaGain.hint')}</span>
                </div>
              </SettingsGroup>
            </div>
          </fieldset>
          )}

          {/* ---- N3FJP + N1MM loggers (moved from Field Day — they serve everyday club logging) ---- */}
          {tab === 'services' && (
          <>
          <fieldset className="settings-section" id="settings-dxkeeper" {...fold('dxkeeper')}>
            {/* ⚠️ The legend is two product names and nothing else — invariant, and it stays
                here for the same reason the mode-name tab labels do. */}
            <legend>DXKeeper (DXLab Suite)</legend>
            <p className="settings-note">
              <T k="settings.dxkeeper.note" tags={{ b: <strong />, em: <em /> }} />
            </p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.dxkeeper.host.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.dxkeeperHost ?? ''}
                  placeholder={t('settings.dxkeeper.host.placeholder')}
                  onChange={(e) => update('dxkeeperHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.dxkeeper.host.hint')}</span>
              </label>

              <label className="settings-field">
                {/* ⚠️ NOT a catalog entry: this label names a control in DXKeeper's OWN
                    English interface — see the note below the input — and a translated one
                    sends the operator looking for a field that is not there. */}
                <span className="settings-label">DXLab Base Port</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  value={form.dxkeeperBasePort ?? 52000}
                  placeholder="52000"
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    updateNum('dxkeeperBasePort', Number.isFinite(n) ? n : 52000)
                  }}
                />
                {/* Deliberately labelled "Base Port", matching DXKeeper's own config panel.
                    DXKeeper listens on base + 1; nothing listens on the base itself, and
                    operators reliably report "52000" because that is the number their screen
                    shows them. Asking for the base and adding 1 ourselves means the value
                    they read off DXKeeper is the value that works. */}
                <span className="settings-hint">
                  <T
                    k="settings.dxkeeper.basePort.hint"
                    tags={{ em: <em />, b: <strong /> }}
                    vals={{ port: (form.dxkeeperBasePort ?? 52000) + 1 }}
                  />
                </span>
              </label>

              <label className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.dxkeeper.uploads.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.dxkeeperUploads === true}
                    className={`toggle${form.dxkeeperUploads === true ? ' on' : ''}`}
                    onClick={() => updateBool('dxkeeperUploads', form.dxkeeperUploads !== true)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  <T k="settings.dxkeeper.uploads.hint" tags={{ em: <em /> }} />
                </span>
              </label>
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-adif-tcp" {...fold('adif-tcp')}>
            <legend>{t('settings.adifTcp.legend')}</legend>
            <p className="settings-note">{t('settings.adifTcp.note')}</p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.adifTcp.host.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.adifTcpHost ?? ''}
                  placeholder={t('settings.adifTcp.host.placeholder')}
                  onChange={(e) => update('adifTcpHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.adifTcp.host.hint')}</span>
                {(form.adifTcpHost ?? '').trim() !== '' && radio?.adifTcpLinkUp != null && (
                  <span
                    className={`settings-hint ${radio.adifTcpLinkUp ? 'ok' : 'warn'}`}
                    role="status"
                    style={{ color: radio.adifTcpLinkUp ? 'var(--state-good)' : 'var(--state-weak)' }}
                  >
                    {radio.adifTcpLinkUp
                      ? t('settings.adifTcp.linkUp')
                      : t('settings.adifTcp.linkDown', { queued: radio.adifTcpQueued ?? 0 })}
                  </span>
                )}
              </label>

              <label className="settings-field">
                <span className="settings-label">{t('settings.adifTcp.port.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={form.adifTcpPort ?? 52001}
                  placeholder="52001"
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    updateNum('adifTcpPort', Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 52001)
                  }}
                />
                <span className="settings-hint">{t('settings.adifTcp.port.hint')}</span>
              </label>
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-n3fjp" {...fold('n3fjp')}>
            <legend>{t('settings.n3fjp.legend')}</legend>
            <p className="settings-note">
              <T k="settings.n3fjp.note" tags={{ b: <strong /> }} />
            </p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.n3fjp.host.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.n3fjpHost ?? ''}
                  placeholder={t('settings.n3fjp.host.placeholder')}
                  onChange={(e) => update('n3fjpHost', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.n3fjp.host.hint')}</span>
              </label>

              <label className="settings-field">
                <span className="settings-label">{t('settings.n3fjp.port.label')}</span>
                <input
                  className="settings-input"
                  type="number"
                  inputMode="numeric"
                  value={form.n3fjpPort ?? 1100}
                  placeholder="1100"
                  onChange={(e) => {
                    markDirty()
                    setForm((prev) => prev ? { ...prev, n3fjpPort: Number(e.target.value) || 1100 } : prev)
                  }}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.n3fjp.port.hint')}</span>
              </label>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n3fjp.useEnter.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n3fjpUseEnter ?? true}
                    className={`toggle${(form.n3fjpUseEnter ?? true) ? ' on' : ''}`}
                    onClick={() => updateBool('n3fjpUseEnter', !(form.n3fjpUseEnter ?? true))}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  <T k="settings.n3fjp.useEnter.hint" tags={{ b: <strong />, code: <code /> }} />
                </span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n3fjp.reportBand.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n3fjpReportBand ?? false}
                    className={`toggle${form.n3fjpReportBand ? ' on' : ''}`}
                    onClick={() => updateBool('n3fjpReportBand', !form.n3fjpReportBand)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.n3fjp.reportBand.hint')}</span>
              </div>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n3fjp.forwardAll.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n3fjpUpload ?? false}
                    className={`toggle${form.n3fjpUpload ? ' on' : ''}`}
                    onClick={() => updateBool('n3fjpUpload', !form.n3fjpUpload)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  <T k="settings.n3fjp.forwardAll.hint" tags={{ b: <strong /> }} />
                </span>
              </div>

              <div className="settings-field">
                <span className="settings-label">{t('settings.n3fjp.test.label')}</span>
                <div className="settings-input-row">
                  <button
                    type="button"
                    className="settings-refresh"
                    onClick={runN3fjpTest}
                    disabled={n3fjpTest.state === 'testing' || !form.n3fjpHost?.trim()}
                    title={t('settings.n3fjp.test.title')}
                  >
                    {n3fjpTest.state === 'testing'
                      ? t('settings.connections.test.busy')
                      : t('settings.n3fjp.test.action')}
                  </button>
                </div>
                {n3fjpTest.state !== 'idle' && n3fjpTest.state !== 'testing' && (
                  // A pass/fail glyph and the answer the connection itself gave. Only the
                  // failures the backend names by a code are this panel's prose, from the
                  // catalog (n3fjpTestFailure).
                  <span className={`cat-result ${n3fjpTest.state}`} role="status">
                    {n3fjpTest.state === 'ok' ? '✓ ' : '✗ '}{n3fjpTest.msg}
                  </span>
                )}
                <span className="settings-hint">{t('settings.n3fjp.test.hint')}</span>
              </div>
            </div>
          </fieldset>

          <fieldset className="settings-section" id="settings-n1mm" {...fold('n1mm')}>
            <legend>{t('settings.n1mm.legend')}</legend>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.n1mm.addr.label')}</span>
                <input
                  className="settings-input"
                  type="text"
                  value={form.n1mmAddr ?? ''}
                  placeholder={t('settings.n1mm.addr.placeholder')}
                  onChange={(e) => update('n1mmAddr', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">
                  {t('settings.n1mm.addr.hint')}{' '}
                  {form.n1mmUpload ? (
                    <strong>{t('settings.n1mm.addr.sending')}</strong>
                  ) : (
                    <strong>{t('settings.n1mm.addr.idle')}</strong>
                  )}
                </span>
              </label>

              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.n1mm.broadcastAll.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.n1mmUpload ?? false}
                    className={`toggle${form.n1mmUpload ? ' on' : ''}`}
                    onClick={() => {
                      const on = !form.n1mmUpload
                      updateBool('n1mmUpload', on)
                      // A toggle with nowhere to send is a dead switch the operator
                      // cannot diagnose. Turning it on with a blank address fills in
                      // the standard local target — visible in the field above and
                      // editable, not a hidden default.
                      if (on && !form.n1mmAddr?.trim()) update('n1mmAddr', '127.0.0.1:12060')
                    }}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">
                  <T
                    k="settings.n1mm.broadcastAll.hint"
                    tags={{ b: <strong />, em: <em /> }}
                  />
                </span>
              </div>
            </div>
          </fieldset>
          </>
          )}

          {/* ---- Confirmations (LoTW / eQSL / QRZ / ClubLog accounts) ---- */}
          {tab === 'services' && (
          <>
          <fieldset className="settings-section" id="settings-confirmations" {...fold('confirmations')} {...cards('confirmations')}>
            <legend>{t('settings.confirmations.legend')}</legend>
            <div className="settings-featgroup">
              {/* ⚠️ Every featgroup title in this fieldset is a service's own name and nothing
                  else — invariant, like a callsign, and it stays here. */}
              <span className="settings-featgroup-title">LoTW</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.lotwUsername}
                    placeholder={t('settings.confirmations.lotw.username.placeholder')}
                    onChange={(e) => update('lotwUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.lotw.username.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={lotwPw}
                      placeholder={t('settings.confirmations.lotw.password.placeholder')}
                      onChange={(e) => setLotwPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveLotwPassword}
                      disabled={!lotwPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetLotwPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T k="settings.confirmations.lotw.password.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.sync.label')}
                  </span>
                  <div className="settings-input-row settings-input-row--wrap">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => onSyncLotw()}
                      disabled={downloading || !form.lotwUsername.trim()}
                    >
                      {lotwSyncing
                        ? t('settings.confirmations.lotw.sync.busy')
                        : t('settings.confirmations.lotw.sync.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onRedownloadLotw}
                      disabled={downloading || !form.lotwUsername.trim()}
                      title={t('settings.confirmations.lotw.redownload.title')}
                    >
                      {t('settings.confirmations.lotw.redownload.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T
                      k="settings.confirmations.lotw.sync.hint"
                      tags={{ b: <strong />, em: <em /> }}
                    />
                  </span>
                </div>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.stationLocation.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.lotwStationLocation}
                    placeholder={t('settings.confirmations.lotw.stationLocation.placeholder')}
                    onChange={(e) => update('lotwStationLocation', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    <T
                      k="settings.confirmations.lotw.stationLocation.hint"
                      tags={{ b: <strong /> }}
                    />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.adifLocation.label')}
                  </span>
                  <span className="settings-input-row">
                    <input
                      type="checkbox"
                      checked={!!form.lotwUseAdifLocation}
                      onChange={(e) => {
                        updateBool('lotwUseAdifLocation', e.target.checked)
                        // The two can never be true at once, so turning traveler mode ON
                        // turns the timer OFF rather than leaving a switch that is checked
                        // and silently refused. The backend gate is the one that holds.
                        if (e.target.checked) updateBool('lotwAutoUpload', false)
                      }}
                      aria-label={t('settings.confirmations.lotw.adifLocation.aria')}
                    />
                    <span className="settings-hint">
                      <T
                        k="settings.confirmations.lotw.adifLocation.hint"
                        tags={{ b: <strong />, em: <em />, code: <code /> }}
                      />
                    </span>
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.lotw.tqslPath.label')}
                  </span>
                  <input disabled={locked('tqslPath')} data-setting="tqslPath"
                    className="settings-input"
                    type="text"
                    value={form.tqslPath}
                    placeholder={t('settings.confirmations.lotw.tqslPath.placeholder')}
                    onChange={(e) => update('tqslPath', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {setAtStation('tqslPath')}
                  <span className="settings-hint">
                    {t('settings.confirmations.lotw.tqslPath.hint')}
                  </span>
                </label>

                {/* Deliberately NOT worded like the sibling "Auto-upload QSOs to …" switches:
                    those push one QSO over HTTP as you log it, this hands a whole batch to
                    TQSL on a timer. Promising push-as-you-log would be a lie about a path
                    that cannot do it. Disabled in traveler mode, with the reason on screen —
                    a dead control that does not say why reads as a bug. */}
                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.lotw.autoUpload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.lotwAutoUpload}
                      disabled={!!form.lotwUseAdifLocation}
                      className={`toggle${form.lotwAutoUpload ? ' on' : ''}`}
                      onClick={() => updateBool('lotwAutoUpload', !form.lotwAutoUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    <T k="settings.confirmations.lotw.autoUpload.hint" tags={{ b: <strong /> }} />
                    {form.lotwUseAdifLocation && (
                      <>
                        {' '}
                        <strong>{t('settings.confirmations.lotw.autoUpload.blocked')}</strong>
                      </>
                    )}
                    {!!form.lotwLastAutoUploadUnix && form.lotwLastAutoUploadUnix > 0 && (
                      <>
                        {' '}
                        {/* The stamp is a LOCAL wall-clock time the panel formats itself, exactly
                            as the LoTW-users count does — `t()` has no locale formatter. */}
                        {t('settings.confirmations.lotw.autoUpload.lastRun', {
                          when: displayLocalDateTime(new Date(form.lotwLastAutoUploadUnix * 1000)),
                        })}
                      </>
                    )}
                  </span>
                </div>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">eQSL</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.username.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.eqslUsername}
                    placeholder={t('settings.confirmations.eqsl.username.placeholder')}
                    onChange={(e) => update('eqslUsername', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.eqsl.username.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.qthNickname.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.eqslQthNickname ?? ''}
                    onChange={(e) => update('eqslQthNickname', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.eqsl.qthNickname.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={eqslPw}
                      placeholder={t('settings.confirmations.eqsl.password.placeholder')}
                      onChange={(e) => setEqslPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveEqslPassword}
                      disabled={!eqslPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetEqslPassword}
                      title={t('settings.confirmations.credential.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {t('settings.confirmations.eqsl.password.hint')}
                  </span>
                </label>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.eqsl.sync.label')}
                  </span>
                  <div className="settings-input-row">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSyncEqsl}
                      disabled={downloading || !form.eqslUsername.trim()}
                    >
                      {eqslSyncing
                        ? t('settings.confirmations.eqsl.sync.busy')
                        : t('settings.confirmations.eqsl.sync.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T k="settings.confirmations.eqsl.sync.hint" tags={{ b: <strong /> }} />
                  </span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.eqsl.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.eqslUpload}
                      className={`toggle${form.eqslUpload ? ' on' : ''}`}
                      onClick={() => updateBool('eqslUpload', !form.eqslUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    {t('settings.confirmations.eqsl.upload.hint')}
                  </span>
                </div>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">QRZ</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.apiKey.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={qrzKey}
                      placeholder={t('settings.confirmations.qrz.apiKey.placeholder')}
                      onChange={(e) => setQrzKey(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveQrzLogbookKey}
                      disabled={!qrzKey}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetQrzLogbookKey}
                      title={t('settings.confirmations.qrz.apiKey.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T k="settings.confirmations.qrz.apiKey.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.qrz.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.qrzLogbookUpload}
                      className={`toggle${form.qrzLogbookUpload ? ' on' : ''}`}
                      onClick={() => updateBool('qrzLogbookUpload', !form.qrzLogbookUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    {t('settings.confirmations.qrz.upload.hint')}
                  </span>
                </div>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.qrz.autoSync.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.qrzAutoSync}
                      className={`toggle${form.qrzAutoSync ? ' on' : ''}`}
                      onClick={() => updateBool('qrzAutoSync', !form.qrzAutoSync)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    {t('settings.confirmations.qrz.autoSync.hint')}
                    {form.qrzLastSyncUnix > 0 && (
                      <>
                        {' '}
                        {/* Local wall-clock time, formatted by the panel — see the LoTW stamp. */}
                        {t('settings.confirmations.qrz.autoSync.lastPull', {
                          when: displayLocalDateTime(new Date(form.qrzLastSyncUnix * 1000)),
                        })}
                      </>
                    )}
                  </span>
                </div>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.qrz.sync.label')}
                  </span>
                  <div className="settings-input-row">
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSyncQrz}
                      disabled={qrzSyncing}
                      title={t('settings.confirmations.qrz.sync.title')}
                    >
                      {qrzSyncing
                        ? t('settings.confirmations.qrz.sync.busy')
                        : t('settings.confirmations.qrz.sync.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T k="settings.confirmations.qrz.sync.hint" tags={{ b: <strong /> }} />
                  </span>
                </div>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">ClubLog</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.email.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.clublogEmail}
                    placeholder={t('settings.confirmations.clublog.email.placeholder')}
                    onChange={(e) => update('clublogEmail', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.clublog.email.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.callsign.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    value={form.clublogCallsign}
                    placeholder={t('settings.confirmations.clublog.callsign.placeholder')}
                    onChange={(e) => update('clublogCallsign', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.clublog.callsign.hint')}
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.password.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={clublogPw}
                      placeholder={t('settings.confirmations.clublog.password.placeholder')}
                      onChange={(e) => setClublogPw(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveClublogPassword}
                      disabled={!clublogPw}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetClublogPassword}
                      title={t('settings.confirmations.clublog.password.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T k="settings.confirmations.clublog.password.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.clublog.apiKey.label')}
                  </span>
                  {/* From afar the station sends no key, only whether it has one saved; and at the
                      station a stream may neither change it nor reveal it. */}
                  <div className="settings-input-row">
                    <input disabled={locked('clublogApiKey') || form.secretsSavedAtStation !== undefined || watched}
                      data-setting="clublogApiKey"
                      className="settings-input"
                      type={clublogKeyShown ? 'text' : 'password'}
                      value={watched ? '' : form.clublogApiKey}
                      placeholder={watched
                        ? t('settings.confirmations.clublog.apiKey.watched')
                        : form.secretsSavedAtStation === undefined
                        ? t('settings.confirmations.clublog.apiKey.placeholder')
                        : form.secretsSavedAtStation.clublogApiKey
                          ? t('settings.confirmations.clublog.apiKey.savedAtStation')
                          : t('settings.confirmations.clublog.apiKey.notSavedAtStation')}
                      onChange={(e) => {
                        // Read before anything else, while the stream's dispatch is still running.
                        if (isStreamInput()) {
                          pushToast(t('remote.lan.atShackOnly'), 'error')
                          return
                        }
                        update('clublogApiKey', e.target.value)
                      }}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    {(form.secretsSavedAtStation === undefined || watched) && (
                      <button
                        type="button"
                        className="settings-refresh"
                        aria-pressed={clublogKeyShown}
                        disabled={watched}
                        title={watched ? t('settings.confirmations.clublog.apiKey.watched') : undefined}
                        onClick={() => {
                          if (isStreamInput()) {
                            pushToast(t('remote.lan.atShackOnly'), 'error')
                            return
                          }
                          setClublogKeyShown((shown) => !shown)
                        }}
                      >
                        {clublogKeyShown
                          ? t('settings.confirmations.clublog.apiKey.hide')
                          : t('settings.confirmations.clublog.apiKey.reveal')}
                      </button>
                    )}
                  </div>
                  {setAtStation('clublogApiKey')}
                  <span className="settings-hint">
                    <T k="settings.confirmations.clublog.apiKey.hint" tags={{ b: <strong /> }} />
                  </span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.clublog.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.clublogUpload}
                      className={`toggle${form.clublogUpload ? ' on' : ''}`}
                      onClick={() => updateBool('clublogUpload', !form.clublogUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    {t('settings.confirmations.clublog.upload.hint')}
                  </span>
                </div>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">HRDLog</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.hrdlog.code.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={hrdlogCode}
                      placeholder={t('settings.confirmations.hrdlog.code.placeholder')}
                      onChange={(e) => setHrdlogCodeField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveHrdlogCode}
                      disabled={!hrdlogCode}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetHrdlogCode}
                      title={t('settings.confirmations.hrdlog.code.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {t('settings.confirmations.hrdlog.code.hint')}
                  </span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.hrdlog.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.hrdlogUpload}
                      className={`toggle${form.hrdlogUpload ? ' on' : ''}`}
                      onClick={() => updateBool('hrdlogUpload', !form.hrdlogUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    <T k="settings.confirmations.hrdlog.upload.hint" tags={{ b: <strong /> }} />
                  </span>
                </div>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">World Radio League</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.wrl.key.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={wrlKey}
                      placeholder={t('settings.confirmations.wrl.key.placeholder')}
                      onChange={(e) => setWrlKeyField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveWrlKey}
                      disabled={!wrlKey}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetWrlKey}
                      title={t('settings.confirmations.wrl.key.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">{t('settings.confirmations.wrl.key.hint')}</span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.wrl.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!!form.wrlUpload}
                      className={`toggle${form.wrlUpload ? ' on' : ''}`}
                      onClick={() => updateBool('wrlUpload', !form.wrlUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">{t('settings.confirmations.wrl.upload.hint')}</span>
                </div>

                <div className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.wrl.export.label')}
                  </span>
                  <button type="button" className="settings-refresh" onClick={onExportForWrl}>
                    {t('settings.confirmations.wrl.export.action')}
                  </button>
                  <span className="settings-hint">{t('settings.confirmations.wrl.export.hint')}</span>
                </div>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">RepeaterBook</span>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.repeaterbook.token.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={rbToken}
                      placeholder={CONFIRMATION_EXAMPLES.rbToken}
                      onChange={(e) => setRbTokenField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveRbToken}
                      disabled={!rbToken}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetRbToken}
                      title={t('settings.confirmations.repeaterbook.token.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    <T
                      k="settings.confirmations.repeaterbook.token.hint"
                      tags={{ b: <strong /> }}
                    />
                  </span>
                </label>
              </div>
            </div>
            <div className="settings-featgroup">
              <span className="settings-featgroup-title">Cloudlog / Wavelog</span>
              <p className="settings-note">
                <T k="settings.confirmations.cloudlog.note" tags={{ b: <strong /> }} />
              </p>
              <div className="settings-grid">
                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.cloudlog.url.label')}
                  </span>
                  <input disabled={locked('cloudlogUrl')} data-setting="cloudlogUrl"
                    className="settings-input"
                    type="text"
                    value={form.cloudlogUrl ?? ''}
                    onChange={(e) => update('cloudlogUrl', e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {setAtStation('cloudlogUrl')}
                  <span className="settings-hint">
                    {t('settings.confirmations.cloudlog.url.hint')}
                  </span>
                  {/* #378: plain http:// is accepted for an address on the operator's own network
                      only, and the API key then travels unencrypted, so say so as it is typed. */}
                  {/^http:\/\//i.test((form.cloudlogUrl ?? '').trim()) && (
                    <span className="settings-note" role="note">
                      {t('settings.confirmations.cloudlog.url.plainHttp', {
                        ranges: CONFIRMATION_EXAMPLES.lanRanges,
                      })}
                    </span>
                  )}
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.cloudlog.stationId.label')}
                  </span>
                  <input
                    className="settings-input"
                    type="text"
                    inputMode="numeric"
                    value={form.cloudlogStationId ?? ''}
                    onChange={(e) => update('cloudlogStationId', e.target.value)}
                    autoComplete="off"
                  />
                  <span className="settings-hint">
                    {t('settings.confirmations.cloudlog.stationId.hint')}
                  </span>
                  {/* #226: Wavelog wants the location NUMBER. A callsign here is answered with
                      HTTP 401 on every contact, and the upload refuses to send it. */}
                  {(form.cloudlogStationId ?? '').trim() !== '' &&
                    !/^\d+$/.test((form.cloudlogStationId ?? '').trim()) && (
                      <span className="settings-note" role="note">
                        {t('settings.confirmations.cloudlog.stationId.notNumber')}
                      </span>
                    )}
                  {/* Wavelog files every QSO under the location's callsign and grid, and refuses
                      one whose STATION_CALLSIGN is not the location's — which Nexus stamps on every
                      contact. So a location that is not the operator is said where it is chosen. */}
                  {cloudlogChosen && cloudlogMismatch?.callsign && (
                    <span className="settings-note" role="note">
                      {t('settings.confirmations.cloudlog.stations.callMismatch', {
                        location: cloudlogChosen.callsign.trim(),
                        call: form.mycall.trim().toUpperCase(),
                      })}
                    </span>
                  )}
                  {cloudlogChosen && cloudlogMismatch?.grid && (
                    <span className="settings-note" role="note">
                      {t('settings.confirmations.cloudlog.stations.gridMismatch', {
                        location: cloudlogChosen.gridsquare.trim(),
                        grid: form.mygrid.trim().toUpperCase(),
                      })}
                    </span>
                  )}
                  {/* #226: ask the instance rather than making the operator go and look. The
                      request carries the API key, so it fires on this press and nowhere else. */}
                  <div className="settings-input-row">
                    <button disabled={cloudlogStationsBusy}
                      type="button"
                      className="settings-refresh"
                      onClick={() => void findCloudlogStations()}
                      title={t('settings.confirmations.cloudlog.stations.title')}
                    >
                      {cloudlogStationsBusy
                        ? t('settings.confirmations.cloudlog.stations.busy')
                        : t('settings.confirmations.cloudlog.stations.find')}
                    </button>
                  </div>
                  {cloudlogStationsError && (
                    <span className="settings-error" role="alert">{cloudlogStationsError}</span>
                  )}
                  {cloudlogStations !== null && cloudlogStations.length === 0 && (
                    <span className="settings-note">
                      {t('settings.confirmations.cloudlog.stations.none')}
                    </span>
                  )}
                  {cloudlogStations !== null && cloudlogStations.length > 0 && (
                    <div className="settings-note cloudlog-stations">
                      {cloudlogStations.map((st) => (
                        <button
                          key={st.stationId}
                          type="button"
                          className="log-filter-chip"
                          onClick={() => {
                            update('cloudlogStationId', st.stationId)
                            setCloudlogPicked(st)
                            setCloudlogStations(null)
                          }}
                        >
                          {`${st.stationId} · ${st.profileName} · ${st.callsign}${
                            st.gridsquare ? ` (${st.gridsquare})` : ''
                          }${st.active ? ' ✓' : ''}`}
                        </button>
                      ))}
                    </div>
                  )}
                </label>

                <label className="settings-field">
                  <span className="settings-label">
                    {t('settings.confirmations.cloudlog.apiKey.label')}
                  </span>
                  <div className="settings-input-row">
                    <input
                      className="settings-input"
                      type="password"
                      value={cloudlogKey}
                      placeholder={t('settings.confirmations.cloudlog.apiKey.placeholder')}
                      onChange={(e) => setCloudlogKeyField(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onSaveCloudlogKey}
                      disabled={!cloudlogKey}
                    >
                      {t('settings.confirmations.credential.set.action')}
                    </button>
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={onForgetCloudlogKey}
                      title={t('settings.confirmations.cloudlog.apiKey.forget.title')}
                    >
                      {t('settings.confirmations.credential.forget.action')}
                    </button>
                  </div>
                  <span className="settings-hint">
                    {t('settings.confirmations.cloudlog.apiKey.hint')}
                  </span>
                </label>

                <div className="settings-field">
                  <label className="settings-toggle">
                    <span className="settings-label">
                      {t('settings.confirmations.cloudlog.upload.label')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.cloudlogUpload ?? false}
                      className={`toggle${form.cloudlogUpload ? ' on' : ''}`}
                      onClick={() => updateBool('cloudlogUpload', !form.cloudlogUpload)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                  <span className="settings-hint">
                    {t('settings.confirmations.cloudlog.upload.hint')}
                  </span>
                </div>
              </div>
            </div>
          </fieldset>
          </>
          )}
          {/* ---- Field Day ---- */}
          {tab === 'contesting' && (
            /* Migrated to the catalog (i18n phase 2) with the Field Day section below, and
               paired with the POTA/SOTA + Field Day surfaces so the wording matches on both
               sides. Invariant and staying here: the class/category and section placeholders
               (1D, 2O, WI), the section list itself, and the event names, which are the
               events' own (FD_EVENT_NAMES). The rest of this file is NOT migrated — see the
               guard's scope note. */
            <fieldset className="settings-section" id="settings-contest-pick" {...fold('contest-pick')}>
              <legend>{t('settings.contestPick.legend')}</legend>
              {/* ⭐ THE EVENT CARD, first on the tab and across every column of it. The event decides
                  the exchange, the dupe rule, the multiplier universe and the Cabrillo headers, and
                  which of the two cards below is drawn (Field Day's, or Your station data).

                  THE EVENT SWITCH: Contest, or one of the two Field Days, which have a setup of
                  their own. A Field Day chip is the pick (`fdEvent`). "Contest" opens the list and
                  changes nothing until a row is picked. Every other contest is chosen from that list
                  (ContestPicker.tsx: the contest setup's own pick list, so the two cannot differ).

                  ⛔ WHILE A CONTEST RUNS THE SWITCH AND THE PICKER ARE LOCKED. A pick plus a Save
                  used to end the running contest at once. Now Stop contest… ends it, and Switch
                  contest… opens the contest setup, which asks before it ends one to start another.

                  The contest NAMES are the events' own — invariant tokens, shared with the header,
                  never translated. */}
              <div className="settings-event">
              <div>
              <div className="settings-field">
                <span className="settings-label">{t('settings.contestPick.event.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.event.aria')}>
                  <button
                    type="button"
                    className={`theme-chip${onContest ? ' active' : ''}`}
                    aria-pressed={onContest}
                    disabled={!!runningEvent}
                    onClick={() => {
                      // From a Field Day: the list opens, and the Field Day stays the pick until a row is chosen.
                      if (isFieldDay(form.fdEvent)) setContestView(true)
                      setPickerOpen(true)
                    }}
                  >
                    {t('settings.contestPick.event.contest')}
                  </button>
                  {(['arrlfd', 'wfd'] as const).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`theme-chip${!onContest && pickedEvent === id ? ' active' : ''}`}
                      aria-pressed={!onContest && pickedEvent === id}
                      disabled={!!runningEvent}
                      onClick={() => {
                        setPickerOpen(false)
                        pickEvent(id)
                      }}
                    >
                      {contestName(id)}
                    </button>
                  ))}
                </div>
                {!onContest &&
                  (() => {
                    const w = eventWindows?.find((x) => x.id === pickedEvent)
                    return w ? (
                      <span className="settings-hint mono" data-event-when>
                        {contestWhen(w, Date.now() / 1000)}
                      </span>
                    ) : null
                  })()}
                <span className="settings-hint">{t('settings.contestPick.event.hint')}</span>
                {/* The lock, said where the switch is. */}
                {runningEvent && !pickAgainstRunning && (
                  <span className="settings-hint" data-event-locked>
                    {t('settings.contestPick.locked', { contest: runningContest })}
                  </span>
                )}
                {/* A pick made here before the contest started, never saved: Save will not switch
                    contests, and one press puts the running contest back as the pick. */}
                {pickAgainstRunning && (
                  <span className="fd-section-warn" role="status" data-event-against>
                    {t('settings.contestPick.contest.running', { pick: pickedContest, contest: runningContest })}{' '}
                    <button
                      type="button"
                      className="settings-refresh"
                      onClick={() => adoptSaved({ fdEvent: runningEvent ?? '' })}
                    >
                      {t('settings.contestPick.keepRunning.action', { contest: runningContest })}
                    </button>
                  </span>
                )}
              </div>

              {onContest && (
              <div className="settings-field" data-contest-picker>
                <span className="settings-label">{t('settings.contestPick.contest.label')}</span>
                <ContestPicker
                  value={noContestYet ? '' : pickedEvent}
                  onPick={pickEvent}
                  windows={eventWindows}
                  exclude={['arrlfd', 'wfd']}
                  disabled={!!runningEvent}
                  open={pickerOpen}
                  onOpenChange={setPickerOpen}
                  onBuild={() => setSetupOpen(true)}
                />
                {noContestYet && (
                  <span className="settings-hint" role="status">
                    {t('settings.contestPick.contest.none', { event: pickedContest })}
                  </span>
                )}
                {/* Edit…, Export… and Delete for the picked one of the operator's own contests. Building
                    a new one, and importing one, are in the contest setup (Start contest…). */}
                {(() => {
                  const own = customContest(form.fdEvent)
                  return own ? (
                    <CustomContestActions
                      contest={own}
                      onEdit={() => {
                        setOwnNote(null)
                        setSetupEdit(own.def.id)
                        setSetupOpen(true)
                      }}
                      onNote={setOwnNote}
                      onDeleted={(id) => {
                        // An unsaved pick of the contest just deleted goes back to the saved pick.
                        setForm((prev) =>
                          prev && prev.fdEvent === id ? { ...prev, fdEvent: savedRef.current?.fdEvent ?? '' } : prev,
                        )
                      }}
                    />
                  ) : null
                })()}
                {ownNote && (
                  <span className={ownNote.bad ? 'fd-section-warn' : 'settings-hint'} role={ownNote.bad ? 'alert' : 'status'}>
                    {ownNote.text}
                  </span>
                )}
                <span className="settings-hint">{t('settings.contestPick.contest.hint')}</span>
              </div>
              )}

              {/* ⭐ THE ROLE. It is READ-ONLY and comes from the live session, because a role
                  is DERIVED from where the operator is, never typed: crossing a state line
                  changes it, and a role the operator could set independently of their
                  location would let the two disagree. Both Field Day events are
                  symmetric — one unconditional role, an empty id — so there is nothing
                  to show yet, and the block says so rather than showing a blank chip. */}
              {/* With "Contest" chosen and no contest picked yet there is no contest to have a role in: the
                  block would describe the Field Day that is still the event. */}
              {!noContestYet && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.contestPick.role.label')}</span>
                {/* THE LIVE SESSION'S role wins when there is one — it is the role
                    contacts are actually going out under. Otherwise the preview, which
                    is what starting the contest right now would produce. The role is
                    shown in words, never its id; the exchange it sends is invariant. */}
                <span className="settings-hint">
                  {(fieldDay?.role ?? rulesetPreview?.role)
                    ? t('settings.contestPick.role.value', {
                        role: contestRoleWords(fieldDay?.role || rulesetPreview?.role || ''),
                      })
                    : t('settings.contestPick.role.symmetric')}
                </span>
                {/* ⭐ WHAT THAT ROLE SENDS. A role id names a rule; this is the thing
                    that goes on the air, and a wrong county is obvious here while it is
                    still free to fix. */}
                {!fieldDay && rulesetPreview?.exchange?.length ? (
                  <span className="settings-hint mono">
                    {rulesetPreview.exchange.join(' ')}
                  </span>
                ) : null}
                {/* …and why no session could be built, if none could — the same
                    sentence mode entry would refuse with, one tab earlier. */}
                {!fieldDay && rulesetPreview?.problem ? (
                  <span className="fd-section-warn" role="alert">
                    {rulesetPreview.problem}
                  </span>
                ) : null}
                {/* ⭐ A US or Canadian call about to send the DX exchange: a WARNING, never a
                    refusal (a US call abroad really is DX). The live session's once the
                    contest runs, else what these settings would start it with. */}
                {(() => {
                  const w = fieldDay ? fieldDay.locationWarning : rulesetPreview?.locationWarning
                  return w ? (
                    <span className="fd-section-warn" role="status">
                      {locationWarningText(w)}
                    </span>
                  ) : null
                })()}
              </div>
              )}

              </div>
              {/* ⭐ CONTEST MODE: Start contest… / Stop contest…, under the picker it starts. Not a switch
                  the form saves any more: Start opens the contest setup (ContestSetupWizard.tsx),
                  which saves the contest with the mode on and checks the engine entered it; Stop opens
                  the end-of-contest checklist. So Settings can no longer save the mode on with a
                  blank exchange and silently not start. Both take effect at once. */}
              <div className="settings-field" data-contest-mode>
                <span className="settings-label">{t('settings.fieldDay.mode.label')}</span>
                <span className="settings-mode-row">
                  {/* The live station's state (the snapshot), not this form's copy: a contest started or
                      stopped elsewhere since Settings opened shows as it is. */}
                  <span role="status">
                    {/* Saved on with a blank Field Day class or section: not entered, and the prompt
                        below says why, so this does not say Off beside it. */}
                    {fieldDay
                      ? t('settings.fieldDay.mode.on', { contest: contestName(fieldDay.event || 'arrlfd') })
                      : form.fdActive && isFieldDay(form.fdEvent) && (!form.fdClass.trim() || !form.fdSection.trim())
                        ? t('settings.fieldDay.mode.waiting')
                        : t('settings.fieldDay.mode.off')}
                  </span>{' '}
                  {fieldDay ? (
                    <>
                      <button
                        type="button"
                        className="settings-refresh"
                        onClick={() => void stopContest()}
                      >
                        {t('settings.fieldDay.mode.stop')}
                      </button>{' '}
                      {/* The one way to another contest while this one runs: the contest setup, which
                          names the running contest and asks for a tick before it ends it. */}
                      <button type="button" className="settings-refresh" onClick={() => setSetupOpen(true)}>
                        {t('settings.contestPick.switch.action')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="settings-refresh"
                      // "Contest" chosen and no contest picked yet: there is nothing to start.
                      disabled={noContestYet}
                      onClick={() => setSetupOpen(true)}
                    >
                      {t('settings.fieldDay.mode.start')}
                    </button>
                  )}
                </span>
                <span className="settings-hint">{t('settings.fieldDay.mode.hint', { contest: pickedContest })}</span>
              </div>
              </div>
            </fieldset>
          )}

          {/* ⭐ FIELD DAY'S OWN FIELDS, for the two Field Day events and for nothing else: class
              and section are their exchange, and the power multiplier (below) is ARRL Field Day's
              alone. A QSO party sends a county or a state, from Your station data above;
              prompting for a Field Day class there would be asking for a value nothing
              transmits. The switch serves every contest and sits in Event; the rules data has its
              own section, last on the tab. */}
          {tab === 'contesting' && fieldDayCard && (
          <fieldset className="settings-section" id="settings-field-day" {...fold('field-day')}>
            <legend>{t('settings.fieldDay.legend')}</legend>
            {/* Drawn for a contest only because a search or a link opened it: say whose it is. */}
            {!isFieldDay(form.fdEvent) && (
              <p className="settings-note" data-off-event>
                {t('settings.fieldDay.offEvent', { contest: pickedContest })}
              </p>
            )}
            {isFieldDay(form.fdEvent) && form.fdActive &&
              (!form.fdClass.trim() || !form.fdSection.trim()) && (
                <p className="settings-note">
                  <T k="settings.fieldDay.needExchange" tags={{ b: <strong /> }} vals={{ contest: pickedContest }} />
                </p>
              )}
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">
                  {(form.fdEvent ?? 'arrlfd') === 'wfd'
                    ? t('settings.fieldDay.category.label')
                    : t('settings.fieldDay.class.label')}
                </span>
                <input
                  className="settings-input mono"
                  type="text"
                  value={form.fdClass}
                  onChange={(e) => update('fdClass', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">
                  {(form.fdEvent ?? 'arrlfd') === 'wfd'
                    ? t('settings.fieldDay.category.hint')
                    : t('settings.fieldDay.class.hint')}
                </span>
              </label>

              {!pickReadsSection && fdSectionField(t('settings.fieldDay.section.hint', { count: FD_SECTION_OPTIONS.length }))}

              {/* ARRL Field Day's power multiplier, shown for it alone: no other contest's score
                  reads it (Winter Field Day scores by its objectives), as the Contest screen's
                  scoring panel already holds. The setting itself is kept as it is. */}
              {(form.fdEvent ?? '').trim() !== 'wfd' && (
              <div className="settings-field">
                <span className="settings-label">{t('settings.fieldDay.power.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.fieldDay.power.aria')}>
                  {([
                    { value: 5, labelKey: 'settings.fieldDay.power.qrp.label',     hintKey: 'settings.fieldDay.power.qrp.hint' },
                    { value: 2, labelKey: 'settings.fieldDay.power.hundred.label', hintKey: 'settings.fieldDay.power.hundred.hint' },
                    { value: 1, labelKey: 'settings.fieldDay.power.high.label',    hintKey: 'settings.fieldDay.power.high.hint' },
                  ] as const).map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`theme-chip${(form.fdPowerMult ?? 1) === p.value ? ' active' : ''}`}
                      aria-pressed={(form.fdPowerMult ?? 1) === p.value}
                      title={t(p.hintKey)}
                      onClick={() => {
                        markDirty()
                        setForm((prev) => prev ? { ...prev, fdPowerMult: p.value } : prev)
                      }}
                    >
                      {t(p.labelKey)}
                    </button>
                  ))}
                </div>
                <span className="settings-hint">{t('settings.fieldDay.power.hint')}</span>
              </div>
              )}
            </div>
          </fieldset>
          )}
          {tab === 'contesting' && stationCard && (
            <fieldset className="settings-section" id="settings-contest-station" {...fold('contest-station')}>
              <legend>{t('settings.contestStation.legend')}</legend>
              {/* ⭐ THE STATION DATA A SENT EXCHANGE NEEDS (§3.4).

                  Until this block existed, `mycall`/`mygrid` plus `fdClass`/`fdSection`
                  were the whole of "where I am" — so a QSO party's in-state role, which
                  sends the operator's COUNTY, had nothing to send. The rules loader now
                  refuses any ruleset naming a sent slot whose source is not one of these
                  fields, which is what makes a contest that ships without its setting a
                  red gate rather than an operator who cannot fill their own exchange at
                  1400 on contest Saturday.

                  Every field is optional and empty by default: none of them can be
                  guessed, and a guessed exchange goes on the air. The hints say which
                  contest each one is for, because most operators will fill in one. */}
              <p className="settings-note">{t('settings.contestStation.note')}</p>
              {/* Drawn for a Field Day only because a search or a link opened it: say whose it is. */}
              {isFieldDay(form.fdEvent) && (
                <p className="settings-note" data-off-event>
                  {t('settings.contestStation.offEvent', { contest: pickedContest })}
                </p>
              )}
              {/* ⭐ THE BOXES THE PICKED CONTEST SENDS COME FIRST, under its name; the rest follow, none
                  hidden (a value typed for another contest stays in reach). Which is which is the
                  engine's answer for this pick (`sentSettings`); until it is known the boxes stand
                  in their one order with no line over them. */}
              {(() => {
                const boxes: [string, ReactNode][] = [
                  ['contest_qth_county', (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.county.label')}</span>
                  <input
                    disabled={locked('contestQthCounty')}
                    className="settings-input mono"
                    type="text"
                    value={form.contestQthCounty ?? ''}
                    onChange={(e) => update('contestQthCounty', upperTyped(e.target))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">{t('settings.contestStation.county.hint')}</span>
                </label>
                  )],
                  ['contest_qth_state', (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.state.label')}</span>
                  <input
                    disabled={locked('contestQthState')}
                    className="settings-input mono"
                    type="text"
                    value={form.contestQthState ?? ''}
                    onChange={(e) => update('contestQthState', upperTyped(e.target))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {/* ⚠️ The one confusion worth spending a line on: a section is not a
                      state. An operator in WNY who types WNY here sends a section into a
                      QSO party's state slot, and no validator downstream can tell. */}
                  <span className="settings-hint">{t('settings.contestStation.state.hint')}</span>
                </label>
                  )],
                  ['contest_check', (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.check.label')}</span>
                  <input
                    disabled={locked('contestCheck')}
                    className="settings-input mono"
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    value={form.contestCheck ?? ''}
                    onChange={(e) => update('contestCheck', normaliseTyped(e.target, (s) => s.replace(/\D/g, '')))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">{t('settings.contestStation.check.hint')}</span>
                </label>
                  )],
                  ['contest_cq_zone', (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.cqZone.label')}</span>
                  <input
                    disabled={locked('contestCqZone')}
                    className="settings-input mono"
                    type="number"
                    min={0}
                    max={40}
                    value={form.contestCqZone || ''}
                    onChange={(e) => update('contestCqZone', clampZone(e.target.value, 40))}
                    autoComplete="off"
                  />
                  <span className="settings-hint">{t('settings.contestStation.cqZone.hint')}</span>
                </label>
                  )],
                  ['contest_itu_zone', (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.ituZone.label')}</span>
                  <input
                    disabled={locked('contestItuZone')}
                    className="settings-input mono"
                    type="number"
                    min={0}
                    max={90}
                    value={form.contestItuZone || ''}
                    onChange={(e) => update('contestItuZone', clampZone(e.target.value, 90))}
                    autoComplete="off"
                  />
                  <span className="settings-hint">{t('settings.contestStation.ituZone.hint')}</span>
                </label>
                  )],
                ]
                const sent = boxes.filter(([name]) => pickSent?.includes(name))
                const notSent = boxes.filter(([name]) => !pickSent?.includes(name))
                // What only a contest that uses it shows: the section, the power, an own contest's typed values.
                const sendsPower = contestSendsPower(form.fdEvent)
                const enteredSlots = customContest((form.fdEvent ?? '').trim())?.enteredSlots ?? []
                const ownShows = pickReadsSection || sendsPower || enteredSlots.length > 0
                const own = (
                  <>
                {pickReadsSection &&
                  fdSectionField(t('settings.contestStation.section.hint', { contest: pickedContest }))}

                {/* Only for a contest whose exchange sends the station's power: nothing else reads
                    it, and none of the shipped contests does (`contestSendsPower`, the station's
                    reading of the rules). A value already stored stays in the form, so a Save keeps it. */}
                {contestSendsPower(form.fdEvent) && (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestStation.power.label')}</span>
                  <input
                    disabled={locked('contestPower')}
                    className="settings-input mono"
                    type="text"
                    value={form.contestPower ?? ''}
                    onChange={(e) => update('contestPower', upperTyped(e.target))}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="settings-hint">{t('settings.contestStation.power.hint')}</span>
                </label>
                )}

                {/* ⭐ WHAT AN OWN CONTEST HAS THE OPERATOR TYPE (an age, a name, text), for the picked
                    one: kept per contest in `contestEntered`, on this computer only — an exported
                    contest file never carries it. */}
                {(() => {
                  const event = (form.fdEvent ?? '').trim()
                  return enteredSlots.map((slot) => (
                    <label className="settings-field" key={slot}>
                      <span className="settings-label">{enteredSlotLabel(event, slot)}</span>
                      <input
                        className="settings-input mono"
                        type="text"
                        data-entered={slot}
                        inputMode={slot === 'AGE' ? 'numeric' : undefined}
                        maxLength={slot === 'AGE' ? 2 : 12}
                        value={form.contestEntered?.[event]?.[slot] ?? ''}
                        onChange={(e) => {
                          const value = enteredTyped(slot, e.target)
                          markDirty()
                          setForm((prev) => {
                            if (!prev) return prev
                            const all = prev.contestEntered ?? {}
                            return { ...prev, contestEntered: { ...all, [event]: { ...(all[event] ?? {}), [slot]: value } } }
                          })
                        }}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {slot !== 'AGE' && <span className="settings-hint">{t('customContest.entered.oneWord')}</span>}
                      <span className="settings-hint">{t('customContest.entered.settingsHint', { contest: contestName(event) })}</span>
                    </label>
                  ))
                })()}
                  </>
                )
                const row = (list: [string, ReactNode][]) => list.map(([name, box]) => <Fragment key={name}>{box}</Fragment>)
                if (!pickSent) {
                  return (
                    <div className="settings-grid">
                      {row(boxes)}
                      {own}
                    </div>
                  )
                }
                // "Used in" heads something or is not drawn: CQ WPX and WAE send RST + serial, none of these.
                return (
                  <>
                    {(sent.length > 0 || ownShows) && (
                      <>
                        <p className="settings-label settings-sent-tag" data-sent="yes">{t('settings.contestStation.used', { contest: pickedContest })}</p>
                        <div className="settings-grid" data-sent-boxes="yes">
                          {row(sent)}
                          {own}
                        </div>
                      </>
                    )}
                    {notSent.length > 0 && (
                      <>
                        <p className="settings-label settings-sent-tag" data-sent="no">{t('settings.contestStation.notUsed', { contest: pickedContest })}</p>
                        <div className="settings-grid" data-sent-boxes="no">{row(notSent)}</div>
                      </>
                    )}
                  </>
                )
              })()}
              {/* The entry's optional "RST sent" box (N1MM's Snt): off, the entry is what it always
                  was. It saves with the form, and shows only in a contest that sends a report. */}
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestPick.rstSent.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestRstSentBox}
                    className={`toggle${form.contestRstSentBox ? ' on' : ''}`}
                    onClick={() => updateBool('contestRstSentBox', !form.contestRstSentBox)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.contestPick.rstSent.hint')}</span>
              </div>
            </fieldset>
          )}

          {tab === 'contesting' && (
            <fieldset className="settings-section" id="settings-contest-category" {...fold('contest-category')}>
              <legend>{t('settings.contestCategory.legend')}</legend>
              {/* ⭐ CATEGORY-OPERATOR is a DECLARATION, so the operator makes it. It is
                  the header that shipped as the string literal `MULTI-OP`: every solo
                  Field Day entry Nexus exported claimed more than one operator was at
                  the station. A new session reads this; the exporter reads the session,
                  because one run of one contest under one callsign IS the entry. */}
              <div className="settings-field">
                <span className="settings-label">{t('settings.contestPick.category.label')}</span>
                <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.category.aria')}>
                  {/* The Cabrillo TOKENS are invariant — they go in the file verbatim. */}
                  {CABRILLO_OPERATOR_CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`theme-chip${(form.contestCategoryOperator || 'SINGLE-OP') === c ? ' active' : ''}`}
                      aria-pressed={(form.contestCategoryOperator || 'SINGLE-OP') === c}
                      disabled={locked('contestCategoryOperator')}
                      onClick={() => update('contestCategoryOperator', c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <span className="settings-hint">{t('settings.contestPick.category.hint')}</span>
              </div>

              {/* ⭐ The three axes Sweepstakes turns into its precedence letter. They are
                  here rather than under "Your station data" because they describe the
                  ENTRY, which is what the other Cabrillo CATEGORY-* headers describe —
                  and because leaving one blank is what refuses an SS session. */}
              {/* ⚠️ The message keys are LITERALS, not built from the field name: the
                  orphan-entry guard scans the source for `t('…')` calls, and a template
                  literal is invisible to it — six catalog entries would read as
                  translated-for-nobody. */}
              {([
                [
                  'contestCategoryPower',
                  CABRILLO_POWER_CATEGORIES,
                  t('settings.contestPick.power.label'),
                  t('settings.contestPick.power.aria'),
                ],
                [
                  'contestCategoryAssisted',
                  CABRILLO_ASSISTED_CATEGORIES,
                  t('settings.contestPick.assisted.label'),
                  t('settings.contestPick.assisted.aria'),
                ],
                [
                  'contestCategoryStation',
                  CABRILLO_STATION_CATEGORIES,
                  t('settings.contestPick.station.label'),
                  t('settings.contestPick.station.aria'),
                ],
              ] as const).map(([field, tokens, label, aria]) => (
                <div className="settings-field" key={field}>
                  <span className="settings-label">{label}</span>
                  <div className="theme-switcher" role="group" aria-label={aria}>
                    {tokens.map((c) => (
                      <button
                        key={c || 'unset'}
                        type="button"
                        className={`theme-chip${(form[field] || '') === c ? ' active' : ''}`}
                        aria-pressed={(form[field] || '') === c}
                        disabled={locked(field)}
                        onClick={() => update(field, c)}
                      >
                        {c || t('settings.contestPick.entryAxes.unset')}
                      </button>
                    ))}
                  </div>
                  {/* NON-ASSISTED is what the log declares; the Unassisted entry switch below is
                      what turns the aids off. While they disagree, one line says so and offers
                      the switch. The declaration never turns it on by itself: it is asked, not
                      inferred (`contest_category_assisted`). */}
                  {field === 'contestCategoryAssisted' && form.contestCategoryAssisted === 'NON-ASSISTED' && !form.unassistedMode && (
                    <span className="settings-hint" data-unassisted-offer>
                      {t('settings.contestPick.assisted.offer')}{' '}
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => declareUnassisted(true)}
                      >
                        {t('settings.contestPick.assisted.offer.action')}
                      </button>
                    </span>
                  )}
                </div>
              ))}
              <span className="settings-hint">{t('settings.contestPick.entryAxes.hint')}</span>
              {/* Winter Field Day has no high-power entry: its Cabrillo takes QRP or LOW, and a
                  power left at HIGH writes no CATEGORY-POWER line rather than one it does not
                  have. Said here, beside the picker that decides it. */}
              {(form.fdEvent ?? '').trim() === 'wfd' && (
                <span className="settings-hint">{t('settings.contestPick.power.wfd')}</span>
              )}
              {/* ONE switch for every QSO-finding assistance source, with the entry's declarations
                  because it and Spotting assistance are one story: that row is what the Cabrillo
                  log says, and this switch turns off the aids that would make it untrue. It takes
                  effect IMMEDIATELY (its own command, not Save) because an operator flips it as an event starts, and
                  a switch that needed a restart mid-contest would be useless. The form field is
                  synced so a later Save cannot write the stale value back. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestCategory.unassisted.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!form.unassistedMode}
                  className={`toggle${form.unassistedMode ? ' on' : ''}`}
                  onClick={() => declareUnassisted(!form.unassistedMode)}
                  aria-label={
                    form.unassistedMode
                      ? t('settings.contestCategory.unassisted.aria.end')
                      : t('settings.contestCategory.unassisted.aria.declare')
                  }
                >
                  <span className="toggle-knob" />
                </button>
                <span className="settings-hint">
                  {t('settings.contestCategory.unassisted.hint')}
                </span>
              </label>
              <AssistanceNote
                unassisted={!!form.unassistedMode}
                sinceUnix={assistLog[0]?.tsUnix ?? null}
              />
              {assistLog.length > 0 && (
                <div className="assist-journal">
                  <span className="settings-label">{t('settings.contestCategory.journal.label')}</span>
                  <ul className="assist-journal-list mono">
                    {assistLog.slice(0, 8).map((e) => (
                      <li key={`${e.tsUnix}-${e.note}`}>
                        <span className="assist-journal-ts">
                          {new Date(e.tsUnix * 1000).toISOString().slice(0, 16).replace('T', ' ')}Z
                        </span>
                        <span className={`assist-journal-state${e.unassisted ? ' unassisted' : ''}`}>
                          {e.unassisted
                            ? t('settings.contestCategory.journal.unassisted')
                            : t('settings.contestCategory.journal.assisted')}
                        </span>
                        {/* The note and the source names are the engine's own words. */}
                        <span className="assist-journal-note">
                          {e.note}
                          {': '}
                          {e.sources.filter((x) => x.active).map((x) => x.name).join(', ') ||
                            t('settings.contestCategory.journal.noSources')}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <span className="settings-hint">
                    <T k="settings.contestCategory.journal.hint" tags={{ code: <code /> }} />
                  </span>
                </div>
              )}
              {/* The address a contest log's Cabrillo EMAIL line carries. Optional, and read
                  when the log is exported rather than when a contest starts: nothing sent on
                  the air depends on it. NAME is the Station tab's operator name. */}
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestPick.email.label')}</span>
                <input
                  disabled={locked('contestEmail')}
                  className="settings-input"
                  type="email"
                  value={form.contestEmail ?? ''}
                  onChange={(e) => update('contestEmail', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.contestPick.email.hint')}</span>
              </label>
              {/* ⭐ THE SPONSOR'S OWN ENTRY LINES. A contest whose rules declare entry classes
                  (the Illinois QSO Party, whose processing software reads the header) is
                  offered exactly those, from the rules data and never from a list kept here;
                  the names are the sponsor's own and are never translated. A saved class that
                  is not one of this contest's shows as unset, which is also what the export
                  does with it. CLUB and the extra OPERATORS are typed, and all three are read
                  when the log is exported. */}
              {rulesetPreview?.entryClasses?.length ? (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestPick.entryClass.label')}</span>
                  <select
                    disabled={locked('contestEntryClass')}
                    className="settings-input"
                    value={
                      rulesetPreview.entryClasses.includes(form.contestEntryClass ?? '')
                        ? form.contestEntryClass
                        : ''
                    }
                    onChange={(e) => update('contestEntryClass', e.target.value)}
                  >
                    <option value="">{t('settings.contestPick.entryAxes.unset')}</option>
                    {rulesetPreview.entryClasses.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <span className="settings-hint">{t('settings.contestPick.entryClass.hint')}</span>
                </label>
              ) : null}
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestPick.club.label')}</span>
                <input
                  disabled={locked('contestClub')}
                  className="settings-input"
                  type="text"
                  value={form.contestClub ?? ''}
                  onChange={(e) => update('contestClub', e.target.value)}
                  autoComplete="off"
                />
                <span className="settings-hint">{t('settings.contestPick.club.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestPick.operators.label')}</span>
                <input
                  disabled={locked('contestOperators')}
                  className="settings-input mono"
                  type="text"
                  value={form.contestOperators ?? ''}
                  onChange={(e) => update('contestOperators', upperTyped(e.target))}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.contestPick.operators.hint')}</span>
              </label>
              {/* ⭐ THE BAND CATEGORY, for a contest whose sponsor lists the bands an entry is entered
                  on: ALL, or one band for a single-band entry. A declaration, never read off the
                  log, because a single-band entrant logs every contact, other bands included. The
                  tokens are the sponsor's, from the rules data; a saved band this contest does not
                  list shows as unset, which is also what the export does with it. */}
              {rulesetPreview?.bandCategories?.length ? (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.contestPick.band.label')}</span>
                  <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.band.aria')}>
                    {['', ...rulesetPreview.bandCategories].map((c) => {
                      const picked = (form.contestCategoryBand ?? '').trim().toUpperCase()
                      const on = rulesetPreview.bandCategories?.find((b) => b.toUpperCase() === picked) ?? ''
                      return (
                        <button
                          key={c || 'unset'}
                          type="button"
                          className={`theme-chip${on === c ? ' active' : ''}`}
                          aria-pressed={on === c}
                          disabled={locked('contestCategoryBand')}
                          onClick={() => update('contestCategoryBand', c)}
                        >
                          {c || t('settings.contestPick.entryAxes.unset')}
                        </button>
                      )
                    })}
                  </div>
                  <span className="settings-hint">{t('settings.contestPick.band.hint')}</span>
                </div>
              ) : null}
              {/* ⭐ THE REST OF WHAT A SPONSOR'S TEMPLATE DECLARES: a multi-operator entry's class,
                  an overlay, the mailing address and the soapbox. Each is offered only for a
                  contest whose sponsor writes it, from the rules data and never from a list kept
                  here, and the class only for a MULTI-OP entry, the only one it is written for.
                  The tokens are the sponsor's and are never translated; a saved one this contest
                  does not have shows as unset, which is also what the export does with it. All
                  are read when the log is exported. */}
              {(form.contestCategoryOperator ?? '') === 'MULTI-OP' &&
              rulesetPreview?.transmitterCategories?.length ? (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.contestPick.transmitter.label')}</span>
                  <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.transmitter.aria')}>
                    {['', ...rulesetPreview.transmitterCategories].map((c) => {
                      const picked = (form.contestCategoryTransmitter ?? '').toUpperCase()
                      const on = (rulesetPreview.transmitterCategories ?? []).includes(picked) ? picked : ''
                      return (
                        <button
                          key={c || 'unset'}
                          type="button"
                          className={`theme-chip${on === c ? ' active' : ''}`}
                          aria-pressed={on === c}
                          disabled={locked('contestCategoryTransmitter')}
                          onClick={() => update('contestCategoryTransmitter', c)}
                        >
                          {c || t('settings.contestPick.entryAxes.unset')}
                        </button>
                      )
                    })}
                  </div>
                  <span className="settings-hint">{t('settings.contestPick.transmitter.hint')}</span>
                </div>
              ) : null}
              {rulesetPreview?.overlayCategories?.length ? (
                <div className="settings-field">
                  <span className="settings-label">{t('settings.contestPick.overlay.label')}</span>
                  <div className="theme-switcher" role="group" aria-label={t('settings.contestPick.overlay.aria')}>
                    {['', ...rulesetPreview.overlayCategories].map((c) => {
                      const picked = (form.contestCategoryOverlay ?? '').toUpperCase()
                      const on = (rulesetPreview.overlayCategories ?? []).includes(picked) ? picked : ''
                      return (
                        <button
                          key={c || 'unset'}
                          type="button"
                          className={`theme-chip${on === c ? ' active' : ''}`}
                          aria-pressed={on === c}
                          disabled={locked('contestCategoryOverlay')}
                          onClick={() => update('contestCategoryOverlay', c)}
                        >
                          {c || t('settings.contestPick.entryAxes.unset')}
                        </button>
                      )
                    })}
                  </div>
                  <span className="settings-hint">{t('settings.contestPick.overlay.hint')}</span>
                </div>
              ) : null}
              {rulesetPreview?.addressHeaders?.length ? (
                <>
                  <label className="settings-field">
                    <span className="settings-label">{t('settings.contestPick.address.label')}</span>
                    <textarea
                      disabled={locked('contestAddress')}
                      className="settings-input le-notes"
                      rows={2}
                      value={form.contestAddress ?? ''}
                      onChange={(e) => update('contestAddress', e.target.value)}
                      autoComplete="off"
                    />
                    <span className="settings-hint">{t('settings.contestPick.address.hint')}</span>
                  </label>
                  <div className="settings-grid">
                    {([
                      ['contestAddressCity', t('settings.contestPick.address.city')],
                      ['contestAddressState', t('settings.contestPick.address.state')],
                      ['contestAddressPostalcode', t('settings.contestPick.address.postalCode')],
                      ['contestAddressCountry', t('settings.contestPick.address.country')],
                    ] as const).map(([field, label]) => (
                      <label className="settings-field" key={field}>
                        <span className="settings-label">{label}</span>
                        <input
                          disabled={locked(field)}
                          className="settings-input"
                          type="text"
                          value={form[field] ?? ''}
                          onChange={(e) => update(field, e.target.value)}
                          autoComplete="off"
                        />
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
              {rulesetPreview?.soapbox ? (
                <label className="settings-field">
                  <span className="settings-label">{t('settings.contestPick.soapbox.label')}</span>
                  <textarea
                    disabled={locked('contestSoapbox')}
                    className="settings-input le-notes"
                    rows={3}
                    value={form.contestSoapbox ?? ''}
                    onChange={(e) => update('contestSoapbox', e.target.value)}
                  />
                  <span className="settings-hint">{t('settings.contestPick.soapbox.hint')}</span>
                </label>
              ) : null}
            </fieldset>
          )}

          {tab === 'contesting' && (
            <fieldset className="settings-section" id="settings-scp-call-history" {...fold('scp-call-history')}>
              <legend>{t('settings.contestAids.legend')}</legend>
              {/* Both are help finding and copying stations, so Unassisted mode turns them off,
                  overriding these switches rather than rewriting them (`Settings::scp_active`).
                  Said here so a switch that reads ON does not look broken during that entry. */}
              {form.unassistedMode && (
                <p className="settings-note">{t('settings.contestAids.unassisted')}</p>
              )}
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestAids.scp.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.scpEnabled !== false}
                  className={`toggle${form.scpEnabled !== false ? ' on' : ''}`}
                  onClick={() => updateBool('scpEnabled', form.scpEnabled === false)}
                  aria-label={t('settings.contestAids.scp.label')}
                >
                  <span className="toggle-knob" />
                </button>
                {/* What is downloaded, from where and when, in plain words (operator, 2026-10-08). */}
                <span className="settings-hint">{t('settings.contestAids.scp.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.contestAids.auto.label')}</span>
                <button disabled={form.scpEnabled === false}
                  type="button"
                  role="switch"
                  aria-checked={form.scpAutoUpdate !== false}
                  className={`toggle${form.scpAutoUpdate !== false ? ' on' : ''}`}
                  onClick={() => updateBool('scpAutoUpdate', form.scpAutoUpdate === false)}
                  aria-label={t('settings.contestAids.auto.label')}
                >
                  <span className="toggle-knob" />
                </button>
                <span className="settings-hint">{t('settings.contestAids.auto.hint')}</span>
              </label>
              <div className="settings-field">
                <span className="settings-hint">
                  {scpStatus && scpStatus.count > 0
                    ? t('settings.contestAids.status.held', {
                        count: scpStatus.count,
                        date: fmtUtc(scpStatus.fetchedAt),
                      })
                    : t('settings.contestAids.status.none')}
                  {scpStatus?.lastError
                    ? ` ${t('settings.contestAids.status.failed', { error: scpStatus.lastError })}`
                    : ''}
                </span>
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={scpBusy || form.scpEnabled === false || !!form.unassistedMode}
                  onClick={() => {
                    setScpBusy(true)
                    scpEnsure(true)
                      .then((s) => {
                        setScpStatus(s)
                        window.dispatchEvent(new Event(CONTEST_LISTS_CHANGED))
                      })
                      .catch(() => {})
                      .finally(() => setScpBusy(false))
                  }}
                >
                  {scpBusy
                    ? t('settings.contestAids.update.busy')
                    : t('settings.contestAids.update.action')}
                </button>
              </div>

              <label className="settings-field">
                <span className="settings-label">{t('settings.contestAids.history.fill.label')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.callHistoryEnabled !== false}
                  className={`toggle${form.callHistoryEnabled !== false ? ' on' : ''}`}
                  onClick={() => updateBool('callHistoryEnabled', form.callHistoryEnabled === false)}
                  aria-label={t('settings.contestAids.history.fill.label')}
                >
                  <span className="toggle-knob" />
                </button>
                <span className="settings-hint">{t('settings.contestAids.history.hint')}</span>
              </label>
              <div className="settings-field">
                <span className="settings-label">{t('settings.contestAids.history.label')}</span>
                <span className="settings-hint">
                  {historyStatus
                    ? t('settings.contestAids.history.held', {
                        file: historyStatus.fileName,
                        count: historyStatus.count,
                        contest: contestName(historyStatus.contest),
                      })
                    : t('settings.contestAids.history.none')}
                  {historyStatus && historyStatus.contest !== ((form.fdEvent ?? '').trim() || 'arrlfd')
                    ? ` ${t('settings.contestAids.history.otherContest', {
                        contest: contestName(historyStatus.contest),
                      })}`
                    : ''}
                </span>
                <span>
                  <button
                    type="button"
                    className="settings-test-btn"
                    disabled={historyBusy}
                    onClick={() => historyFileRef.current?.click()}
                    title={t('settings.contestAids.history.import.title', {
                      contest: contestName(form.fdEvent?.trim()),
                    })}
                  >
                    {historyBusy
                      ? t('settings.contestAids.history.import.busy')
                      : t('settings.contestAids.history.import.action')}
                  </button>
                  <button
                    type="button"
                    className="settings-test-btn"
                    disabled={historyBusy || !historyStatus}
                    onClick={() => {
                      clearCallHistory()
                        .then(() => {
                          setHistoryStatus(null)
                          window.dispatchEvent(new Event(CONTEST_LISTS_CHANGED))
                        })
                        .catch(() => {})
                    }}
                  >
                    {t('settings.contestAids.history.clear.action')}
                  </button>
                </span>
                {/* The TLE import's pattern: the file is read here and handed over as text, and
                    it is bound to the contest picked above at this moment. */}
                <input
                  ref={historyFileRef}
                  type="file"
                  accept=".txt,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (!f) return
                    // The id the strip compares against: a blank picker is ARRL Field Day, as
                    // `canonical_contest` reads it (the station canonicalises it again).
                    const contest = (form.fdEvent ?? '').trim() || 'arrlfd'
                    setHistoryBusy(true)
                    f.text()
                      .then((text) => importCallHistory(text, f.name, contest))
                      .then((st) => {
                        setHistoryStatus(st)
                        window.dispatchEvent(new Event(CONTEST_LISTS_CHANGED))
                        pushToast(
                          t('settings.contestAids.history.import.ok', {
                            count: st.count,
                            contest: contestName(st.contest),
                          }),
                          'success',
                          5000,
                        )
                      })
                      .catch((err) =>
                        pushToast(
                          t('settings.contestAids.history.import.failed', {
                            error: `${err instanceof Error ? err.message : err}`,
                          }),
                          'error',
                        ),
                      )
                      .finally(() => setHistoryBusy(false))
                  }}
                />
              </div>
            </fieldset>
          )}

          {tab === 'contesting' && (
            <fieldset className="settings-section" id="settings-contest-keys" {...fold('contest-keys')}>
              <legend>{t('settings.contestKeys.legend')}</legend>
              {/* ENTER SENDS MESSAGE — off in every cockpit until the operator turns it on here, one
                  switch per cockpit, then the steps each cockpit's set sends (the role picker). It
                  all saves with the form. */}
              <span className="settings-hint">{t('settings.contestKeys.hint')}</span>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.cw.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmCw}
                    className={`toggle${form.contestEsmCw ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmCw', !form.contestEsmCw)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.rtty.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmRtty}
                    className={`toggle${form.contestEsmRtty ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmRtty', !form.contestEsmRtty)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.phone.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmPhone}
                    className={`toggle${form.contestEsmPhone ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmPhone', !form.contestEsmPhone)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.contestKeys.phone.hint')}</span>
              </div>
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.contestKeys.callOnce.label')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!form.contestEsmCallOnce}
                    className={`toggle${form.contestEsmCallOnce ? ' on' : ''}`}
                    onClick={() => updateBool('contestEsmCallOnce', !form.contestEsmCallOnce)}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                <span className="settings-hint">{t('settings.contestKeys.callOnce.hint')}</span>
              </div>
              {/* CW: the ACTIVE profile's steps. A profile on the built-in sets is not the
                  operator's to map — its texts change with the contest — so it shows the
                  built-in steps and no control; Customize in Settings ▸ CW makes it theirs. */}
              <div className="settings-field cw-macro-editor">
                <span className="settings-label">
                  {t('settings.contestKeys.cw.steps.label', {
                    profile:
                      cwProfiles[activeCwIdx]?.name ||
                      t('settings.cw.macros.profiles.unnamed', { n: activeCwIdx + 1 }),
                  })}
                </span>
                {activeCwMacros.length ? (
                  <EsmRolePicker
                    cockpit="cw"
                    builtIn={cwBuiltInRoles(activeCwMacros)}
                    own={cwProfiles[activeCwIdx]?.esmRoles}
                    slots={activeCwMacros}
                    keys={MACRO_KEYS}
                    onChange={setCwEsmRoles}
                  />
                ) : (
                  <EsmRolePicker cockpit="cw" builtIn={CW_BUILT_IN_ROLES} keys={MACRO_KEYS} />
                )}
                <span className="settings-hint">
                  {activeCwMacros.length
                    ? t('settings.contestKeys.cw.steps.own')
                    : t('settings.contestKeys.cw.steps.builtIn')}
                </span>
              </div>
              <div className="settings-field cw-macro-editor">
                <span className="settings-label">{t('settings.contestKeys.rtty.steps.label')}</span>
                <div className="cw-macro-row">
                  <select
                    className="settings-input"
                    aria-label={t('rtty.macroSet.aria')}
                    value={esmRttySet}
                    onChange={(e) => setEsmRttySet(macroSetId(e.target.value))}
                  >
                    <option value="everyday">{t('rtty.macroSet.everyday')}</option>
                    <option value="contest">{t('rtty.macroSet.contest')}</option>
                  </select>
                </div>
                <EsmRolePicker
                  cockpit="rtty"
                  builtIn={RTTY_SET_ROLES[esmRttySet]}
                  own={form.macros.rttyEsmRoles?.[esmRttySet]}
                  slots={resolveRttySet(form.macros.rttyProfiles, esmRttySet, t)}
                  keys={MACRO_KEYS}
                  onChange={(roles) => setRttyEsmRoles(esmRttySet, roles)}
                />
                <span className="settings-hint">{t('settings.contestKeys.rtty.steps.hint')}</span>
              </div>
              <div className="settings-field cw-macro-editor">
                <span className="settings-label">{t('settings.contestKeys.phone.steps.label')}</span>
                <EsmRolePicker
                  cockpit="phone"
                  builtIn={VOICE_SLOT_ROLES}
                  own={form.voiceEsmRoles}
                  slots={esmVoiceSlots(form.voiceMessages ?? [])}
                  keys={VOICE_KEYS}
                  onChange={setVoiceEsmRoles}
                />
                <span className="settings-hint">{t('settings.contestKeys.phone.steps.hint')}</span>
              </div>
            </fieldset>
          )}

          {/* WHO'S WHO — the three identities a club event uses, side by side.
              A club site answers "who are you?" three ways and they are NOT the same
              answer: the club call goes on the air, the position is which tent you are
              sitting in, the operator is who is at the key right now and it changes when
              people swap. All three already existed as settings; nothing showed them as a
              set, which is why the position name read as a mystery box (club report,
              2026-08-30). THIS IS A VIEW, NOT NEW STATE — every row edits the same `form`
              field its other home does, so a change here saves and shows there. The
              position name MOVED here from the club-sync section below: a second control
              for the same field on the same tab would have deepened the confusion. */}
          {tab === 'contesting' && (
          <fieldset className="settings-section" id="settings-field-day-identity" {...fold('field-day-identity')}>
            <legend>{t('settings.fdWho.legend')}</legend>
            <p className="settings-note">{t('settings.fdWho.note')}</p>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label">{t('settings.fdWho.call.label')}</span>
                <input
                  className="settings-input"
                  value={form.mycall}
                  onChange={(e) => update('mycall', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.fdWho.call.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.fdWho.position.label')}</span>
                <input
                  className={`settings-input${posNameInvalid ? ' invalid' : ''}`}
                  aria-invalid={posNameInvalid}
                  value={form.fdPositionName ?? ''}
                  onChange={(e) => {
                    setPosNameInvalid(false)
                    setFdJoinNote(null)
                    update('fdPositionName', e.target.value)
                  }}
                />
                <span className="settings-hint">{t('settings.fdWho.position.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label">{t('settings.fdWho.operator.label')}</span>
                <input
                  className="settings-input"
                  value={form.fdOperator ?? ''}
                  onChange={(e) => update('fdOperator', e.target.value)}
                  placeholder={t('settings.fdWho.operator.placeholder')}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="settings-hint">{t('settings.fdWho.operator.hint')}</span>
              </label>
            </div>
          </fieldset>
          )}
          {/* Club sync (Nexus↔Nexus): host one event per club, every position
              streams its contacts to it over the LAN. While hosting is on, the
              port answers anyone who can reach this computer on any network it
              is on, with no join password — the toggle's copy says so — and the
              inbound surface is data-plane only (rows into the club log;
              nothing can key TX, touch CAT, or change settings). */}
          {tab === 'contesting' && (
          <fieldset className="settings-section" id="settings-field-day-club" {...fold('field-day-club')}>
            <legend>{t('settings.fdClub.legend')}</legend>
            {/* Club sync runs the picked contest's own rules, and the engine refuses it for a
                contest whose merged log would be wrong whoever built it
                (`Engine::club_sync_refusal`). Said here, where it is turned on. */}
            {clubRefusalHere && (
              <p className="settings-note" role="note">
                {clubSyncRefusalText(clubRefusalHere, contestName(form.fdEvent?.trim()))}
              </p>
            )}
            <label className="settings-field">
              <span className="settings-label">{t('settings.fdClub.host.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.fdHostEnable}
                className={`toggle${form.fdHostEnable ? ' on' : ''}`}
                onClick={() => updateBool('fdHostEnable', !form.fdHostEnable)}
                aria-label={
                  form.fdHostEnable
                    ? t('settings.fdClub.host.aria.disable')
                    : t('settings.fdClub.host.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.fdClub.host.hint')}</span>
              {/* The ports a club event needs through a firewall, said where the event is
                  switched on, on every platform. */}
              <span className="settings-hint">
                {t('settings.fdClub.firewall.hint', {
                  host: form.fdHostPort ?? 42073,
                  search: CLUB_SEARCH_PORT,
                  board: form.fdScoreboardPort ?? 7373,
                })}
              </span>
            </label>
            {/* Windows only, and never from afar: Nexus's own three rules, through Windows'
                administrator prompt (the one Repair clock asks through), and where they stand.
                With the firewall off there is nothing to allow, and the button says so. */}
            {IS_WINDOWS && (
              <div className="settings-field" data-club-firewall="">
                {clubFw !== undefined &&
                  clubFirewallLines(clubFw).map((l) => (
                    <p
                      key={l.key}
                      className={l.alert ? 'settings-note settings-warn' : 'settings-note'}
                      role={l.alert ? 'alert' : 'status'}
                      data-club-firewall={l.key}
                    >
                      {l.text}
                    </p>
                  ))}
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={clubFwBusy || clubFw?.state === 'off'}
                  onClick={() => pressClubFirewall('allow')}
                >
                  {clubFwBusy
                    ? t('settings.fdClub.firewall.busy')
                    : clubFw?.state === 'off'
                      ? t('settings.fdClub.firewall.nothing')
                      : t('settings.fdClub.firewall.allow')}
                </button>
                {clubFw?.ours && (
                  <button
                    type="button"
                    className="settings-test-btn"
                    disabled={clubFwBusy}
                    onClick={() => pressClubFirewall('remove')}
                  >
                    {t('settings.fdClub.firewall.remove')}
                  </button>
                )}
                {clubFwNote && (
                  <p className="settings-note settings-warn" role="alert" data-club-firewall="press">
                    {clubFwNote}
                  </p>
                )}
              </div>
            )}
            {form.fdHostEnable && (
              <p className="settings-note">{t('settings.fdClub.host.note')}</p>
            )}
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label" id="settings-label-fdEventName">{t('settings.fdClub.eventName.label')}</span>
                <input
                  aria-labelledby="settings-label-fdEventName"
                  className="settings-input"
                  value={form.fdEventName ?? ''}
                  onChange={(e) => update('fdEventName', e.target.value)}
                />
                <span className="settings-hint">{t('settings.fdClub.eventName.hint')}</span>
              </label>
              <label className="settings-field">
                <span className="settings-label" id="settings-label-fdHostPort">{t('settings.fdClub.hostPort.label')}</span>
                <input
                  aria-labelledby="settings-label-fdHostPort"
                  className="settings-input mono"
                  type="number"
                  min={1024}
                  max={65535}
                  value={form.fdHostPort ?? 42073}
                  onChange={(e) => {
                    markDirty()
                    setForm((prev) =>
                      prev ? { ...prev, fdHostPort: Number(e.target.value) || 42073 } : prev,
                    )
                  }}
                />
                <span className="settings-hint">{t('settings.fdClub.hostPort.hint')}</span>
              </label>
            </div>
            <div className="settings-grid">
              <label className="settings-field">
                <span className="settings-label" id="settings-label-fdJoinAddr">{t('settings.fdClub.join.label')}</span>
                <input data-setting="fdJoinAddr"
                  aria-labelledby="settings-label-fdJoinAddr"
                  className="settings-input mono"
                  value={form.fdJoinAddr ?? ''}
                  onChange={(e) => update('fdJoinAddr', e.target.value)}
                  disabled={locked('fdJoinAddr') || (!!form.fdHostEnable)}
                />
                {setAtStation('fdJoinAddr')}
                <span className="settings-hint">
                  {form.fdHostEnable
                    ? t('settings.fdClub.join.hostingHint')
                    : t('settings.fdClub.join.hint')}
                </span>
              </label>
            </div>
            <div className="settings-field">
              <button
                type="button"
                className="settings-test-btn"
                disabled={fdScanBusy}
                onClick={() => {
                  setFdScanBusy(true)
                  setFdJoinNote(null)
                  fdDiscoverEvents()
                    .then(setFdScan)
                    .catch(() => setFdScan([]))
                    .finally(() => setFdScanBusy(false))
                }}
              >
                {fdScanBusy
                  ? t('settings.fdClub.discover.busy')
                  : t('settings.fdClub.discover.action')}
              </button>
              {fdScan !== null && fdScan.length === 0 && !fdScanBusy && (
                <span className="settings-hint">
                  {t('settings.fdClub.discover.empty', { secs: FIND_CLUB_EVENTS_SECS })}
                </span>
              )}
              {(fdScan ?? []).map((b) => (
                <button disabled={hostingHere}
                  key={b.host}
                  type="button"
                  className="settings-test-btn"
                  onClick={() => void joinFoundEvent(b.host)}
                  title={
                    hostingHere
                      ? t('settings.fdClub.join.hostingHint')
                      : t('settings.fdClub.discover.pick.title', { host: b.host })
                  }
                >
                  {t('settings.fdClub.discover.pick.label', {
                    event: b.event || b.call,
                    host: b.host,
                  })}
                </button>
              ))}
              {/* A hosting laptop joins only its own event: why the buttons above are off. */}
              {hostingHere && (fdScan ?? []).length > 0 && (
                <span className="settings-hint">{t('settings.fdClub.join.hostingHint')}</span>
              )}
              {fdJoinNote && (
                <p className="settings-note settings-warn" role="alert" data-club-join="">
                  {fdJoinNote}
                </p>
              )}
            </div>
            {/* The section's refusal sentence again, where a click's join line would be: the
                station runs no club link for a contest it refuses (`joinRefusalHere`). */}
            {joinRefusalHere && (
              <p ref={joinRefusalRef} className="settings-note settings-warn" role="alert">
                {clubSyncRefusalText(joinRefusalHere, contestName(savedRef.current?.fdEvent?.trim()))}
              </p>
            )}
            {/* Where this laptop's club link stands, as saved (`features/clubLink.ts`): the host's
                line with the addresses to type, or this laptop's join. Said under Join event at,
                where an address is typed, and right under the list, where a found event is
                joined, so the line a click starts shows beside it; whatever the Field Day mode
                switch says. */}
            {clubLink &&
              clubLinkLines(clubLink).map((l) => (
                <p
                  key={l.key}
                  ref={l.key === 'link' ? joinLineRef : undefined}
                  className={l.alert ? 'settings-note settings-warn' : 'settings-note'}
                  role={l.alert ? 'alert' : 'status'}
                  data-club-link={l.key}
                >
                  {l.text}
                  {l.addrs?.map((a, i) => (
                    <Fragment key={a}>
                      {i > 0 ? ADDR_SEP : ' '}
                      <span className="mono">{a}</span>
                    </Fragment>
                  ))}
                  {l.code && (
                    <>
                      {' '}
                      <span className="mono">{t('fieldDay.club.code', { code: l.code })}</span>
                    </>
                  )}
                </p>
              ))}
            {/* The spectator scoreboard: a read-only page of the club score for
                a TV/projector on the site LAN, served by the HOST position
                (tempo_app::fd_scoreboard — GET/HEAD only; the toggle is the
                LAN opt-in, and the data is what the event already broadcasts
                on the air). */}
            <label className="settings-field">
              <span className="settings-label">{t('settings.fdBoard.label')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={!!form.fdScoreboard}
                className={`toggle${form.fdScoreboard ? ' on' : ''}`}
                onClick={() => updateBool('fdScoreboard', !form.fdScoreboard)}
                aria-label={
                  form.fdScoreboard
                    ? t('settings.fdBoard.aria.disable')
                    : t('settings.fdBoard.aria.enable')
                }
              >
                <span className="toggle-knob" />
              </button>
              <span className="settings-hint">{t('settings.fdBoard.hint')}</span>
            </label>
            {form.fdScoreboard && (
              <div className="settings-grid">
                <div className="settings-field">
                  <span className="settings-label">{t('settings.fdBoard.port.label')}</span>
                  <input
                    className="settings-input mono"
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.fdScoreboardPort ?? 7373}
                    onChange={(e) => {
                      markDirty()
                      setForm((prev) =>
                        prev
                          ? { ...prev, fdScoreboardPort: Number(e.target.value) || 7373 }
                          : prev,
                      )
                    }}
                  />
                  <span className="settings-hint">{t('settings.fdBoard.port.hint')}</span>
                </div>
                <div className="settings-field">
                  <span className="settings-label">{t('settings.fdBoard.url.label')}</span>
                  {fdBoard?.running && fdBoard.url ? (
                    <>
                      <code className="rig-share-addr mono">{fdBoard.url}</code>
                      <button
                        type="button"
                        className="settings-linkbtn"
                        onClick={() => {
                          void navigator.clipboard?.writeText(fdBoard.url ?? '').catch(() => {})
                        }}
                      >
                        {t('settings.fdBoard.url.copy')}
                      </button>
                    </>
                  ) : (
                    <span className="settings-hint">
                      {fdBoard?.error ?? t('settings.fdBoard.url.pending')}
                    </span>
                  )}
                  {!form.fdHostEnable && (
                    <span className="settings-hint">{t('settings.fdBoard.notHosting')}</span>
                  )}
                </div>
              </div>
            )}
          </fieldset>
          )}
          {/* ---- Contest list and rules updates ----
              Rules data currency (fd-rules.json): the parameters behind every contest's scoring,
              windows, bonuses and sections. It was the last row of the first card, where a check of
              a data file read as part of picking a contest; it is its own section, last on the tab,
              in every contest. The status lines are one live region, and when the data was last
              checked sits beside the button.
              TWO BUILDS, AND EVERY WORD TRUE IN EACH (`fdRules.keyed`). With the rules-signing key
              the station checks a minute or two after it starts and daily, unless the switch here is
              off, and a newer signed file is put in use at once; the last check's result, from either
              path, is a line of the status region. Without the key there is no automatic check, so
              no switch: the button is the only check, and a download applies at the next start. The
              switch is the station's own (set_fd_rules_auto_check is refused from a computer driving
              it), so there it is drawn read-only and says so. */}
          {tab === 'contesting' && (
          <fieldset className="settings-section" id="settings-contest-rules-updates" {...fold('contest-rules-updates')}>
            <legend>{t('settings.contestRules.legend')}</legend>
            <div className="settings-field" role="status">
              <span className="settings-hint">
                {fdRules === null
                  ? t('settings.fdRules.empty')
                  : t('settings.fdRules.status', {
                      year: fdRules.rulesYear,
                      date: fdRules.activeGenerated.slice(0, 10),
                    })}
              </span>
              {fdRules !== null &&
                fdRules.installedGenerated !== '' &&
                fdRules.installedGenerated > fdRules.activeGenerated && (
                  <span className="settings-hint">
                    {t('settings.fdRules.pending', {
                      date: fdRules.installedGenerated.slice(0, 10),
                    })}
                  </span>
                )}
              {fdRules !== null && fdRules.rulesYear < new Date().getUTCFullYear() && (
                <span className="settings-hint">
                  {t('settings.fdRules.stale', { year: fdRules.rulesYear })}
                </span>
              )}
              {/* The last check's result, from the automatic check or the button. Not while a press
                  from this page has just failed (its own line says that, and this would be the
                  earlier result), and not a file kept for the next start, which the line above
                  already says while it is true. */}
              {fdRulesFailed === null && fdRules !== null && fdRulesResult(fdRules) !== null && (
                <span className={/^(refused|failed)/.test(fdRules.lastResult ?? '') ? 'settings-warn' : 'settings-hint'}
                  data-rules-result={fdRules.lastResult}>
                  {fdRulesResult(fdRules)}
                </span>
              )}
              {fdRulesFailed !== null && (
                <span className="settings-warn">{t('settings.fdRules.lastFailed', { detail: fdRulesFailed })}</span>
              )}
            </div>
            {fdRules?.keyed === true && (
              <div className="settings-field">
                <label className="settings-toggle">
                  <span className="settings-label">{t('settings.fdRules.auto.label')}</span>
                  <button disabled={driving} data-setting="fdRulesAutoCheck"
                    type="button"
                    role="switch"
                    aria-checked={fdRules.autoCheck !== false}
                    className={`toggle${fdRules.autoCheck !== false ? ' on' : ''}`}
                    onClick={() => {
                      setFdRulesAutoCheck(fdRules.autoCheck === false)
                        .then(setFdRules)
                        .catch((e) => pushToast(e instanceof Error ? e.message : String(e), 'error'))
                    }}
                  >
                    <span className="toggle-knob" />
                  </button>
                </label>
                {driving && (
                  <span className="settings-hint" data-set-at-station="fdRulesAutoCheck">{t('settings.stationOnly.hint')}</span>
                )}
                <span className="settings-hint">{t('settings.fdRules.auto.hint')}</span>
              </div>
            )}
            <div className="settings-field">
              <div className="lotw-users-row">
                {fdRules !== null && (
                  <span className="settings-hint" data-rules-checked>
                    {/* The last time the server was reached. An attempt that could not reach it
                        records only `attemptedAt` and is said here quietly, never as a failure:
                        offline, the automatic check shows nothing. */}
                    {fdRules.fetchedAt > 0
                      ? t('settings.fdRules.checked', {
                          when: displayLocalDateTime(new Date(fdRules.fetchedAt * 1000)),
                        })
                      : (fdRules.attemptedAt ?? 0) > 0
                        ? t('settings.fdRules.neverReached')
                        : t('settings.fdRules.neverChecked')}
                  </span>
                )}
                <button
                  type="button"
                  className="settings-test-btn"
                  disabled={fdRulesFetching}
                  onClick={() => {
                    setFdRulesFetching(true)
                    fetchFdRules()
                      .then((st) => {
                        setFdRules(st)
                        setFdRulesFailed(null)
                        const pending =
                          st.installedGenerated !== '' &&
                          st.installedGenerated > st.activeGenerated
                        pushToast(
                          pending
                            ? t('settings.fdRules.update.done', {
                                date: st.installedGenerated.slice(0, 10),
                              })
                            : st.lastResult === 'installed'
                              ? t('settings.fdRules.update.installed', {
                                  date: st.activeGenerated.slice(0, 10),
                                })
                              : t('settings.fdRules.update.current', {
                                  date: st.activeGenerated.slice(0, 10),
                                }),
                          'success',
                          5000,
                        )
                      })
                      .catch((e) => {
                        const detail = e instanceof Error ? e.message : String(e)
                        setFdRulesFailed(detail)
                        pushToast(t('settings.fdRules.update.failed', { detail }), 'error')
                      })
                      .finally(() => setFdRulesFetching(false))
                  }}
                >
                  {fdRulesFetching
                    ? t('settings.fdRules.update.busy')
                    : t('settings.fdRules.update.action')}
                </button>
              </div>
              <span className="settings-hint">
                {fdRules?.keyed === true ? t('settings.fdRules.hintKeyed') : t('settings.fdRules.hint')}
              </span>
            </div>
          </fieldset>
          )}
          </div>
        </div>
        {/* THE STATUS COLUMN, from lg on a tab with live read-outs (Radio, Services): what StatusSlot
            draws there. Scrolls on its own; nothing in it is covered. */}
        {statusOn && <aside className="settings-status" aria-label={t('settings.status.aria')} ref={setStatusEl} />}
        </div>
        </SettingsStatusPane.Provider>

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
          {status === 'saved' && !error && (
            <span className="settings-ok" role="status">{t('settings.panel.saved')}</span>
          )}
          <button
            type="submit"
            className="settings-save"
            // Not disabled on an empty callsign — clicking routes to the Station tab with a clear
            // message (handleSubmit), rather than a greyed button that gives no reason or fix.
            disabled={status === 'saving'}
          >
            {status === 'saving' ? t('settings.panel.saving') : t('settings.panel.save')}
          </button>
        </div>
      </form>
    </section>
    </SettingsOpenTarget.Provider>
  )
}

/**
 * #370 — a text box that edits a LIST: the APRS-IS Watched calls, the digipeater path, the JS8
 * groups and the three quick-reply chip sets. It shows the operator's own text while they type and
 * hands it to the field's parser on EVERY change, so the list is always current: a separator can be
 * typed, and a Save that never leaves the box (Enter in any box submits this form) saves what is in
 * it. Leaving the box shows the list as it was read, joined the one way.
 *
 * Each of the six used to render `list.join(', ')` as its value. Every keystroke re-parsed the text
 * and React wrote the parsed list straight back into the box, so whatever the parse drops, the comma
 * of `W1ABC,` or the space of `TNX ` in a chip set that trims each entry, could never be typed, and
 * the next call glued on (`W1ABCK2DEF`). The Blocked-callsigns box keeps its raw text the same way,
 * but parses only as it is left, which suits its own save verb and would lose a Save here.
 */
function ListInput({
  entries,
  onText,
  ...input
}: {
  entries: readonly string[]
  /** The box's text on every change: the field's own parse and set, exactly as before. */
  onText: (text: string) => void
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      {...input}
      value={draft ?? entries.join(', ')}
      onChange={(e) => {
        setDraft(e.target.value)
        onText(e.target.value)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}
