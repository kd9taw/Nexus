// THE GUARD — a migrated surface cannot drift back to hardcoded English.
//
// Migrating 250 files is a long job, and every long job in this tree has the same failure: the
// migrated part decays while the rest is being done, because nothing stops the next feature
// from adding a plain `title="…"` next to a translated one. So this exists before the second
// batch, not after the last.
//
// IT COMPUTES. The detector PARSES each file with the TypeScript compiler (already a
// devDependency — no new one) and asks the syntax tree which strings reach an operator: JSX
// text, the handful of attributes that are read aloud or shown on hover, string literals used
// as JSX children, and the first argument of the calls that put prose on screen. It never
// greps for a phrase, and it never asserts a phrase is absent — the presence-matching CSS
// tests that let dead fixes ship twice are the reason that rule exists in this project.
//
// IT IS PROVEN TO FIRE ON EVERY RUN, not once by hand: `the detector fires` below parses a
// fixture written to break every rule and asserts it is caught, kind by kind. A guard that has
// only ever been green is a guard nobody has tested. (It was also driven red by hand against
// the real files while it was written — a `title="Stop"` added to SettingsStation.tsx produced
// `components/SettingsStation.tsx:114 attr:title "Stop"`.)
//
// ---------------------------------------------------------------------------------------
// ⚠️ SCOPE — WHAT THIS DOES NOT COVER, stated because a partial guard read as a total one is
// worse than none.
// ---------------------------------------------------------------------------------------
//
//   • It checks exactly the files in MIGRATED. Everything else — including the other 8,900
//     lines of SettingsPanel.tsx, which appears in PARTIAL for its keys alone — is
//     deliberately unchecked and still hardcoded English.
//   • The list only ever GROWS. Removing a file from it is how a surface silently un-migrates,
//     so removal needs the same scrutiny as the migration did.
//   • It cannot see prose that reaches the operator from Rust (~440 `format!` sites), from a
//     data registry (`features/registry.ts` labels, `settings/registry.ts` labels/keywords),
//     or from a string built with `+`. Those are phase-2 and phase-3 decisions.
//   • It cannot tell a WRONG translation from a right one, and it cannot tell that a key is
//     used in the right place. It only proves the English is not baked into the JSX.
//   • A prose string hidden behind a named constant (`const MSG = 'Saved'; <b>{MSG}</b>`)
//     passes. That is the deliberate escape hatch invariant TOKENS use (see GUIDE_EXAMPLES),
//     and it costs an author a conscious act.

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { EN, type MessageKey } from './index'
import { APPLY_GROUPS, SAFETY } from '../settings/howSaves'
import { OLD_PAGES } from '../settings/oldPlaces'
import { PANEL_FILES } from '../settings/panelSource.testkit'

/**
 * The migrated surfaces. ADD A FILE HERE THE MOMENT YOU MIGRATE IT — and not before, or CI
 * goes red on strings nobody has moved yet.
 *
 * The pilot is "Settings ▸ Station": the fieldset itself, the search box that is the way into
 * it, and the first-run banner that points at it — plus `RevealNudge.tsx`, which is here for
 * one reason: the Station surface has no emphasised prose, and the rich-text path needs to be
 * proven on a real shipped sentence rather than on a fixture.
 */
const MIGRATED = [
  'components/ExchangeFill.tsx',
  'components/HeardMeMark.tsx',
  'features/heardMe.ts',
  'components/OsnScoreChip.tsx',
  'components/OsnSettings.tsx',
  'shell/OsnStep.tsx',
  'components/RttyBaudPicker.tsx',
  'components/ListenLevel.tsx',
  'remote-web/AudioListen.tsx',
  'remote-web/RemoteApp.tsx',
  'remote-web/StreamView.tsx',
  'remote-web/stream-capture.ts',
  'remote-web/stream-link.ts',
  'remote-native/RemoteStation.tsx',
  'remote-native/stream-input.ts',
  // One clean way into streaming (2026-10-02) — born migrated: the beta line, the name a browser
  // gives itself, and the question Nexus asks at the shack.
  'remote-web/BetaNote.tsx',
  'remote-web/browser-label.ts',
  'remote-native/RemoteApprovalPrompt.tsx',
  // The Remote site's first visit and its empty state — born migrated.
  'remote-web/RemoteLanding.tsx',
  // Subscribe's Billing country question (2026-11-12) — born migrated.
  'remote-web/BillingCountryField.tsx',
  // The account card's notice address, moved through a mailed code (2026-11-13) — born migrated.
  'remote-web/NoticeAddress.tsx',
  // Remote over this network's card (2026-10-04) — born migrated: the switch, the status line, the
  // pairing window, the paired computers and the reset.
  'remote-native/LanStation.tsx',
  // The shack's one Devices list (2026-10-25) — born migrated: by person, a row per device, its badges,
  // its state and its details.
  'remote-native/DevicesList.tsx',
  // Its other end's sentences (2026-10-04) — born migrated: a station not reached, or not found by
  // name, and a typed address that is not one.
  'remote-native/lanReach.ts',
  // The Stations on this network window's page (2026-10-04) — born migrated: its list, its pairing
  // dialog and every reason this computer's Nexus gives, each a sentence.
  'lan/LanApp.tsx',
  // Settings' one Connect to my station… entry — born migrated: its label, button, hint and failure line.
  'lan/ConnectEntry.tsx',
  // The Mail screen — born migrated.
  'components/MailView.tsx',
  // …and its panes, split out of it whole: they were migrated as part of it.
  'components/mail/mailText.ts',
  'components/mail/MailFoldersPane.tsx',
  'components/mail/MailListBar.tsx',
  'components/mail/MailMessagePane.tsx',
  'components/mail/MailCompose.tsx',
  'components/mail/addressBook.ts',
  'components/mail/AddressBox.tsx',
  'components/mail/MailContacts.tsx',
  'components/mail/useAddressBook.ts',
  'components/mail/MailReader.tsx',
  'components/mail/MailAccountPane.tsx',
  'components/mail/MailSessionPane.tsx',
  'components/SettingsStation.tsx',
  'components/SettingsContestingTab.tsx',
  'components/SettingsRotatorAmpTab.tsx',
  'components/SettingsHomeTab.tsx',
  'components/SettingsPageList.tsx',
  'components/StationLight.tsx',
  'settings/stationHealth.ts',
  'components/SettingsAppTab.tsx',
  'components/SettingsAppearanceTab.tsx',
  'components/SettingsSpotsTab.tsx',
  'components/SettingsSatellitesTab.tsx',
  'components/SettingsFtTab.tsx',
  'components/SettingsKeyboardTab.tsx',
  'components/SettingsCwTab.tsx',
  'components/SettingsJs8Tab.tsx',
  'components/SettingsAprsTab.tsx',
  'components/SettingsSstvTab.tsx',
  'components/SettingsPhoneTab.tsx',
  'components/SettingsWeakSignalTab.tsx',
  'components/SettingsRemoteTab.tsx',
  'components/StationProfiles.tsx',
  'components/AntennaFields.tsx',
  'settings/antenna.ts',
  // Settings ▸ Logbook ▸ Automatic log copy: born migrated.
  'components/SettingsLogCopy.tsx',
  // A profile's display name, apart from the editor so a panel that names a profile does not import the editor.
  'components/stationProfileName.ts',
  // Settings ▸ Appearance ▸ Colours (2026-09-26) — born migrated: the section's rows, and the role
  // table whose `labelKey`/`hintKey` entries name every role and preset word.
  'components/SettingsColours.tsx',
  'features/paletteRoles.ts',
  // Settings ▸ Appearance ▸ Workspace ▸ Look (2026-09-26) — born migrated, the same pair: the row,
  // and the looks table whose `labelKey` entries name each look.
  'components/SettingsLooks.tsx',
  'features/looks.ts',
  // The tier pills (features/tierPills), moved out of shell/ShellBars: their tooltips are catalogued; their
  // names and tags are the modes' own tokens.
  'features/tierPills.ts',
  // The board engine's canvas and head (features/boards): born migrated, the tab list's and the head's
  // accessible names and the head divider's label.
  'features/boards/BoardCanvas.tsx',
  // FT's radio line (features/widgets/ft/RadioLine): born migrated. Hound, Native and Companion are the
  // backend's and WSJT-X's own names, written as constants, as in the FT cockpit.
  'features/widgets/ft/RadioLine.tsx',
  // The cockpit widget list (features/widgets/cockpitWidgets): each widget's title, through the catalogue.
  'features/widgets/cockpitWidgets.ts',
  // FT's factory boards (features/widgets/ft/ftBoards): born migrated, each board named by the layout picker's words.
  'features/widgets/ft/ftBoards.tsx',
  // FT's board widgets (features/widgets/ft/FtWidgets): the panes the cockpit drew, moved onto the board, and the
  // popped-out waterfall's re-dock bar, which names what holds its cell.
  'features/widgets/ft/FtWidgets.tsx',
  // Conditions on boards (step 4): the screen, its boards, the map moved out of ConnectView and the map's
  // widget — born migrated.
  'components/ConditionsScreen.tsx',
  'components/connect/ConditionsMap.tsx',
  'features/conditions/conditionsBoards.ts',
  'features/conditions/boardAnswer.ts',
  'features/conditions/conditionsMigrate.ts',
  'features/widgets/conditions/ConditionsMapWidget.tsx',
  'components/connect/MapLayersMenu.tsx',
  'features/conditions/mapLayers.ts',
  'features/layerNotes.ts',
  // FT's Needed on this band (features/widgets/ft/NeededBand): born migrated. The call, the grid, the entity,
  // the SNR and the need tags are data.
  'features/widgets/ft/NeededBand.tsx',
  // FT's Guided board (features/widgets/ft/guided): born migrated. Calls, grids, countries, reports and need tags
  // are data; ✓ and — are glyphs.
  'features/widgets/ft/guided/GuidedWidgets.tsx',
  // The Moon panel (features/widgets/ft/MoonPanel): born migrated. WSJT-X's method and control names are its words
  // in every language; the angles, the shifts and the grid are data.
  'features/widgets/ft/MoonPanel.tsx',
  'features/widgets/ft/moonSteer.ts',
  // Settings ▸ Licenses (2026-10-05) — born migrated: the header button, its dialog and the two
  // lines shown while the texts load or when a build does not carry them.
  'components/SettingsLicenses.tsx',
  // About Nexus: the frame around the legal texts, which stay English (legalNotices.ts).
  'components/AboutNexus.tsx',
  'components/LegalNotices.tsx',
  'components/AboutFoot.tsx',
  'components/LicenseText.tsx',
  // The RTTY F-key surface (2026-09-17): the macro buttons, their editor and the set switch,
  // and the set model's caption keys. Migrated as they were written. RttyCockpit.tsx stays on
  // PARTIAL for its stop controls; nothing here stops a transmission.
  'components/RttyMacroEditor.tsx',
  'features/rttyMacros.ts',
  // PSK's F-key surface (#316), and the components the two modes now share. `MacroEditor.tsx`
  // holds NO string of its own — every caption arrives resolved from a mode's own wrapper,
  // because this scanner and the orphan check read LITERAL `t('key')` call sites and a key
  // composed from a mode prefix would report its whole namespace as unused. Nothing in any of
  // the three stops a transmission; PskCockpit.tsx stays on PARTIAL for its stop controls.
  'components/MacroEditor.tsx',
  'components/PskMacroEditor.tsx',
  // The keyboard-mode TX line RTTY and PSK share — born migrated: display only, it stops
  // nothing, and its plate tokens are named constants.
  'components/KeyboardTxLine.tsx',
  // The date format field (#554) — born migrated: its patterns are named format tokens.
  'components/SettingsDateFormat.tsx',
  // How far back B4 counts — born migrated: its three stored values are not words.
  'components/SettingsB4Since.tsx',
  // The graphics card choice (#670) — born migrated: the command it names is a named constant.
  'components/SettingsGraphicsCard.tsx',
  'components/SettingsOwnLogbook.tsx',
  // The button that takes the club's class and section, born migrated.
  'components/ClubTakeExchange.tsx',
  'features/ownLogbook.ts',
  // JTTY's cockpit (receive): every string through `t()`, its tokens held as named constants.
  'components/JttyCockpit.tsx',
  'features/pskMacros.ts',
  // CW's half of the same surface: its keys and their editor, captioned from CW's own catalog
  // keys. It stops nothing; CwCockpit.tsx's Esc and Stop TX are the stops.
  'components/CwMacroEditor.tsx',
  // The words for macro keys 13–16 (2026-11-01), born migrated: their name where an F-key's would
  // go and the line that says a click sends them. It stops nothing.
  'features/macroSlotWords.ts',
  // The layout, Full or Simple (features/layout), born migrated: the bar's switch, its Settings row, the setup
  // wizard's step and the one-time offer on a small screen. None of them is a transmit control.
  'shell/LayoutSwitch.tsx',
  'components/SettingsLayoutRow.tsx',
  'components/WizardLayoutStep.tsx',
  'useLayoutOffer.ts',
  'components/SettingsClusterNodes.tsx',
  // The FreeDV list's switch and its spots' words, born migrated.
  'components/SettingsFreedvList.tsx',
  'features/freedvList.ts',
  'useFreedvListAsk.ts',
  'components/SettingsSearch.tsx',
  // The help behind the "?", the services' lines and the search in the help: born catalogued.
  'components/SettingsHelp.tsx',
  // The sentence under the receive level, born catalogued. It stops nothing.
  'components/RxAdvice.tsx',
  'components/RxLevelLine.tsx',
  'components/SettingsSaving.tsx',
  'components/ServiceLine.tsx',
  'settings/helpSearch.ts',
  // Where the old Settings' pages and sections went, for the search and the "Was under" lines: born catalogued.
  'settings/oldPlaces.ts',
  'components/SettingsWasUnder.tsx',
  // What the operator changed: the marks, the page and its words, born catalogued.
  'components/SettingsChanged.tsx',
  'components/SettingsRail.tsx',
  'settings/whatChanged.ts',
  'components/OnboardingBanner.tsx',
  'components/prop/ModelBasis.tsx',
  'components/RevealNudge.tsx',
  // Client mode (2026-10-07) — born migrated: the banner of a computer driving another station,
  // and the words for a call it refused or could not make.
  'components/ClientBanner.tsx',
  // Settings ▸ FT8 decoder (the JTDX-style decoder's style, presets and knobs) and its CPU-guard
  // notice (2026-11-14), born migrated.
  'components/JtdxDecoderFields.tsx',
  'useFt8StepDownNotice.ts',
  // Its decoding readout (2026-11-20), born migrated.
  'components/DecodeLoadReadout.tsx',
  'features/clientWords.ts',
  // The words for a restore refused while the radio is keyed (2026-10-29), born migrated.
  'features/restoreWords.ts',
  // The CAT launch Nexus refuses itself (a Hardware handshake where RTS keys the transmitter),
  // shown in the operator's language in the CAT status and Test CAT — born migrated.
  'features/catDetail.ts',
  // Why TX is locked for the dial that is not shown.
  'features/txOtherDial.ts',
  'features/noPower.ts',
  // The one-window radio refusal in the operator's language (its English is the backend's, matched, never shown).
  'radioRefusal.ts',
  // PTT Method VOX keys nothing, said on a Phone PTT press (2026-12-11), born migrated.
  'voxNotice.ts',
  // The saved keys held back until the operator confirms them (2026-10-28), born migrated.
  'components/KeyConfirmBanner.tsx',
  'components/OwnLogbookWarning.tsx',
  // This computer ▸ Audio (2026-10-08), born migrated: a driving computer's headset.
  'components/ThisComputerAudio.tsx',
  'components/ShackFilesSave.tsx',
  'features/shackFiles.ts',
  // Batch 1 (2026-08-18) — the getting-started guide and the app's own notices. Pure prose,
  // no radio state: the guide is documentation, the update banner and crash fallback are the
  // app talking about itself. Chosen as the first batch because GettingStartedGuide.tsx is
  // the densest markup surface in the tree, which is what proves the `<T>` marker path at
  // volume rather than on one shipped sentence.
  'components/GettingStartedGuide.tsx',
  'components/AssistanceNote.tsx',
  // #637: the line in Settings ▸ Alert sounds saying why the sounds are off.
  'components/SoundsOffNote.tsx',
  'components/UpdateBanner.tsx',
  'features/updateCheck.ts',
  'components/ErrorBoundary.tsx',
  'main.tsx',
  // Batch 2 (2026-08-18) — the logbook and QSO entry. The densest UNITS surface in the tree:
  // every callsign, RST, band, mode, frequency, park reference and ADIF field name in these
  // five files is invariant and stays in the code (LOG_EXAMPLES in LogEntry.tsx,
  // PARK_PROGRAMS, and the Q-code/service labels beside them), while the prose
  // around them moves. It also carried nine of the tree's hand-rolled plurals, which is what
  // proves the `{{count}}` path on real shipped counts rather than on a fixture.
  'components/Logbook.tsx',
  // The Logbook's column chooser and the column model whose labels it shows — born migrated.
  'components/LogColumnsMenu.tsx',
  'components/LogFilterBar.tsx',
  'features/logColumns.ts',
  // The Logbook's QSL glyph column, its key and the docked contact card — born migrated. The glyphs'
  // letters and the service names are invariant (like the Q-code labels in Logbook.tsx).
  'components/QslGlyphs.tsx',
  'components/LogContactDock.tsx',
  'features/qslGlyphs.ts',
  // The words for a LoTW upload that skipped contacts, which the Logbook and the Awards
  // upload buttons share — born migrated.
  'features/lotwSkips.ts',
  // The question a LoTW upload asks about contacts that record no station call: born migrated.
  'features/lotwNoCall.ts',
  // The words for an export that lacks recent changes the logbook database did not hold yet,
  // which the Logbook's exports and Settings' WRL export share — born migrated.
  'features/exportLacks.ts',
  // The Logbook contact card (it took over #313's detail view) — born migrated: every string in it
  // is a catalog key.
  'components/ContactCard.tsx',
  'components/QsoHistory.tsx',
  'components/RecentlyDeleted.tsx',
  // The import preview and its no-loss report's words — born migrated.
  'components/ImportPreview.tsx',
  'components/Iota.tsx',
  'features/logImport.ts',
  'components/LogTools.tsx',
  'components/LogDupes.tsx',
  'components/LogBulkEdit.tsx',
  'components/LogCheck.tsx',
  'components/LogGridFill.tsx',
  'components/LogCallbookUpdate.tsx',
  'features/logCleanup.ts',
  // The Logbook's country picker — born migrated: the entity names and numbers it lists are data.
  'components/LogCountryPicker.tsx',
  'components/LogEntry.tsx',
  // Removing the newest contest contact: the strip's and the contest screen's sentences.
  'features/contestRemoval.ts',
  // Editing a logged contest contact (2026-10-11): the edit's words and its in-place form, which
  // the strip and the contest screen share — born migrated; mode and band names are tokens.
  'features/contestEdit.ts',
  'components/ContestContactEdit.tsx',
  // The club link's words (2026-10-10), which Settings' club section and the Contest screen
  // share — born migrated.
  'features/clubLink.ts',
  // Club sync's Windows Firewall lines (2026-10-10), Settings' club section — born migrated.
  'features/clubFirewall.ts',
  'components/LogConfirm.tsx',
  'components/StationCard.tsx',
  'components/CallCard.tsx',
  'components/StationList.tsx',
  // The WATCH tile (2026-09-23) — born migrated: its word and tooltip are catalog keys, shared
  // by the Stations list above, the Call Roster and Spots.
  'components/WatchTile.tsx',
  // Batch 3 (2026-08-18) — awards, journey, stats and the needed board. Two things this
  // batch proves that the first two did not: the AWARD NAMES are invariant tokens exactly as
  // callsigns are (DXCC, WAZ, VUCC, IOTA name programmes an operator applies to — a
  // translated one names nothing), and a REGISTRY can be migrated without touching its
  // consumers. `needVisuals.ts` and `statusMeta.ts` are label tables a dozen surfaces index
  // directly; their words resolve through getters, so the record shape is unchanged and the
  // lookup happens when the string is read rather than when the module loads.
  'components/AwardsView.tsx',
  'components/AwardsMore.tsx',
  'components/AwardStatus.tsx',
  'components/AwardProgressPane.tsx',
  'components/BoardImportDialog.tsx',
  // Report a problem: born migrated.
  'components/ReportProblemDialog.tsx',
  'useCrashReportNotice.ts',
  'usePlugInMessage.ts',
  'components/BoardTagPicker.tsx',
  'components/BoardOffer.tsx',
  'components/CallStatsPane.tsx',
  'components/RecentQsosPane.tsx',
  'components/AwardsJourney.tsx',
  'components/JourneyView.tsx',
  'components/NeededPanel.tsx',
  'components/StatsView.tsx',
  'components/StatsTimeline.tsx',
  'features/needVisuals.ts',
  'statusMeta.ts',
  'useJourneyUnlocks.ts',
  // Batch 4 (2026-08-18) — the maps, the globes and the propagation panes. The WIDEST
  // batch (33 files) and the densest MEASUREMENT surface in the tree: grids, bearings,
  // distances, SFI/Kp/A/Bz indices, MUF in MHz, R/S/G scale letters and every band and
  // mode name on these screens is an invariant token and stays in the code (MUF_LABEL,
  // INDEX, PATH_SP/PATH_LP, ENGINE_P533, QRZ_LABEL and the RSG letters). It also draws the
  // line this phase does NOT cross: the prose these surfaces receive from the BACKEND —
  // workability words, band reasons, insight sentences, window headlines — is interpolated
  // as a value, never translated, and moves in phase 3.
  'components/MapView.tsx',
  'components/MapLayersPanel.tsx',
  'components/MapPicker.tsx',
  'components/MapStylePick.tsx',
  'components/MapLegend.tsx',
  // The APRS map's own pieces (its groups, the list, the street map's offer, the key) and its paint.
  'components/AprsMapParts.tsx',
  'features/aprsMapDraw.ts',
  'components/Globe3D.tsx',
  'components/QsoGlobe.tsx',
  'components/globeWebgl.tsx',
  'components/GlobeGuard.tsx',
  'components/StreetMap.tsx',
  'components/StreetDownloadSheet.tsx',
  'components/SettingsStreetMaps.tsx',
  'propViz.ts',
  'openingAlert.ts',
  // An opening's name and hover on the maps, both 2-D and 3-D.
  'features/openingWedges.ts',
  'features/b4Last.ts',
  'stormAlert.ts',
  // The Kp-now words and the aurora chip's watch word (caps and ovals).
  'capsNow.ts',
  // The station's alerts: the rotator STOP's two toasts.
  'useStationAlerts.ts',
  // The flare heads-up toast, its copy in the catalog like the storm toast's.
  'flareAlert.ts',
  // The NOAA storm-watch heads-up toast (once per watch serial).
  'arrivalAlert.ts',
  'tv/ConnectTv.tsx',
  // The dashboard bar over the Connect pop-out and the TV page: the index names, `UTC` and the
  // clock digits are tokens; its prose (the Stay behind toggle, the hover words) is the catalog's.
  'components/DashboardBar.tsx',
  'components/DashRail.tsx',
  'components/DxpeditionsView.tsx',
  'features/dxpedChase.ts',
  'features/dxpedAlarm.ts',
  'features/chaseFeed.ts',
  'features/shareCard.ts',
  // The POTA/SOTA lists' failed-fetch toast, said once a window now that the lists are feeds here.
  'features/connectFeeds.ts',
  'components/prop/ActivityMatrix.tsx',
  'components/prop/BandAdvisor.tsx',
  'components/prop/BandConditionStrip.tsx',
  'components/prop/BandTiles.tsx',
  'components/prop/BeaconMonitor.tsx',
  'components/prop/BestBandTable.tsx',
  'components/prop/ChaseFeedPane.tsx',
  // FlareChip.tsx — the flare chip, moved out of MapView when the 3-D globe gained it too; born
  // catalogued, so its `map.flare.*` entries are read here and not taken for orphans.
  'components/prop/FlareChip.tsx',
  'components/prop/ChasePane.tsx',
  'components/prop/ClockPane.tsx',
  'components/prop/KpOutlookPane.tsx',
  // The "coming" chip on the map and globe: NOAA's watch, the model line, a measured arrival.
  'components/prop/ArrivalChip.tsx',
  // The polar-cap and aurora chips on the map and globe (caps and ovals).
  'components/prop/CapsChips.tsx',
  // The six-hour replay bar and its Layers-panel button, and the sun disc with NOAA's active regions.
  'components/prop/ReplayBar.tsx',
  'components/prop/SunRegionsDisc.tsx',
  // The space-weather chip stack: two chips and "+N more" on a narrow map, and the list it opens.
  'components/prop/WxChipStack.tsx',
  'components/dxped/DxpedOnAir.tsx',
  'components/dxped/DxpedTimeline.tsx',
  'components/dxped/DxpedDetail.tsx',
  'components/dxped/dxpedWords.ts',
  'components/prop/dxpedLink.ts',
  'components/prop/GetoutCompass.tsx',
  'components/prop/GreylineWindow.tsx',
  'components/prop/InsightFeed.tsx',
  'components/prop/LikelihoodHeatmap.tsx',
  'components/prop/MapInsightRail.tsx',
  'components/prop/MeasuredMuf.tsx',
  'components/prop/OpeningStrip.tsx',
  'components/prop/OpeningsLogPane.tsx',
  'components/prop/PathWhy.tsx',
  'features/pathWhy.ts',
  'components/prop/PathRoute.tsx',
  'features/pathRoute.ts',
  'features/pathRibbon.ts',
  'components/prop/PathDayStrip.tsx',
  'components/prop/RouteSwitch.tsx',
  'features/pathDay.ts',
  // Every prediction and schedule time in both zones ("14:00 UTC · 08:00 local").
  'features/zoneTime.ts',
  // The local echo beside every UTC time box ("= 20:00 local, Mon").
  'features/localEcho.ts',
  // Best times to work a call: the answer, its chart, the box (Conditions).
  'features/bestTimes.ts',
  'components/prop/BestTimesAnswer.tsx',
  'components/prop/BestTimesChart.tsx',
  'components/prop/BestTimesPane.tsx',
  'components/prop/MeteorHourStrip.tsx',
  'components/prop/ReachPane.tsx',
  'components/prop/RatePane.tsx',
  'components/prop/AvailablePane.tsx',
  'components/connect/BoardAnswerLine.tsx',
  'components/prop/SatTimelinePane.tsx',
  'components/prop/SatNextPane.tsx',
  'components/prop/ComingPane.tsx',
  'components/prop/BandLadderPane.tsx',
  'components/prop/SatDopplerPane.tsx',
  'components/prop/HeardNearPane.tsx',
  // The Open Spotting Network's band-figure boxes — born migrated. The server's credit line and its reasons are
  // drawn as sent; fields, bands, entity names and figures are data.
  'components/osn/OsnBox.tsx',
  'components/osn/OsnBandsPane.tsx',
  'components/osn/OsnDxccPane.tsx',
  'components/osn/OsnReachPane.tsx',
  'components/osn/ReportCardView.tsx',
  'features/osnFigures.ts',
  'features/osnCard.ts',
  'components/BestTimesCard.tsx',
  // The flare / proton overlay on a path and the outlook's "now" line (solar paths and outlook).
  'features/pathNow.ts',
  'components/prop/SpaceNowLine.tsx',
  'features/pathGrade.ts',
  'components/prop/PathGradeCell.tsx',
  'components/prop/ContactPath.tsx',
  'components/prop/ScalesAnnunciator.tsx',
  'components/prop/SolarTrends.tsx',
  'components/prop/SpaceWxGauges.tsx',
  // Batch 5 (2026-08-18) — spots, the watch list, the display filters and the Settings
  // sections that configure them. The firehose is nearly ALL tokens: every callsign,
  // spotter, DXCC entity, US state, band, mode, submode, frequency and cluster comment on
  // these screens is data and stays in the code, as do the POTA/SOTA programme names, the
  // P/S/✈/B badge glyphs, `de`, `DXCC`, and the prefix/grid examples the watch and hide
  // filters quote in their hints. It also proves the registry-by-getter
  // path a second time: `SpotLegend.tsx`'s two badge tables resolve their words when read,
  // so `BandStrip.tsx` — which this batch does not own — reads them unchanged.
  'components/SpotsPanel.tsx',
  // The worked window's picker, out of SpotsPanel so the Call Roster can share it.
  'components/WorkedWindowSelect.tsx',
  // The search box and chips the Spots and Needed boards share, born migrated.
  'components/SharedFilterChips.tsx',
  // The Phone FreeDV pane (2026-10-14) — born migrated: calls, mode names, SNRs, frequencies and the
  // address are tokens.
  'components/FreedvPane.tsx',
  // …and FreeDV inside Nexus (born migrated, the same tokens).
  'components/FreedvNativePane.tsx',
  'features/radev2Channels.ts',
  'components/SpotDialog.tsx',
  'components/ParkStateReview.tsx',
  // Check confirmations (2026-10-07) — born migrated: LoTW, calls, bands, modes and credit codes
  // are tokens, held as data or a named constant.
  'components/ConfirmationReview.tsx',
  // Check eQSL sent marks — born migrated: calls, bands and modes are data.
  'components/EqslSentMarkReview.tsx',
  // Cards to send (2026-10-27) — born migrated: calls, bands, modes and the label stocks' product
  // names are tokens.
  'components/QslCardsToSend.tsx',
  'components/SpotLegend.tsx',
  'components/BandMap.tsx',
  'components/ContestSpotMe.tsx',
  'components/SpotsSpotMe.tsx',
  'features/freqMarkers.ts',
  'components/PounceBanner.tsx',
  'components/WatchlistPanel.tsx',
  // The one-time notice that the retired "Wanted watch list" joined the watch list (2026-09-24).
  'features/watchlistFold.ts',
  'components/HideCallsPicker.tsx',
  'components/CountryWantPicker.tsx',
  'components/CountryExclude.tsx',
  'components/RoamPanel.tsx',
  'alerts.ts',
  'alertClips.ts',
  // Batch 6 (2026-08-18) — POTA/SOTA, Field Day and the Settings ▸ Contesting sections that
  // set them up. The whole review here is the units rule, and it lands on the EXCHANGE: park
  // and summit references (K-1234, W7A/MN-001), ARRL/RAC section codes and their division
  // names, Field Day class and category strings (3A, 2O) with the H/I/M/O letters, the FD
  // mode codes (DIG/CW/PH), every score and multiplier, and the FD_BONUSES names — all of
  // them values an entry is submitted with, so all of them stay in the code. So do the
  // programme and event names themselves (POTA, SOTA, ARRL Field Day, Winter Field Day,
  // WFD): they name a thing an operator enters, exactly as an award name does, and a
  // translated one names nothing. What moved is the prose around them. Deliberately NOT
  // migrated and flagged in the file: the Summary and Dupe-sheet EXPORTS, which build a
  // fixed-width document rather than interface prose.
  'components/PotaSotaView.tsx',
  // The state an activator is in (2026-10-05): born migrated. The 64 place names are catalog keys,
  // spelled out one by one; the code a row shows ("ND") is the ADIF STATE value, a token.
  'features/otaStates.ts',
  // "Spot me" (2026-09-14): born migrated — the confirm and every per-target result are catalog
  // keys; "pota.app" and "DX cluster" in them name the services.
  'selfSpot.ts',
  // The activation's notices (2026-10-25): born migrated, both sentences catalog keys.
  'useActivationNotices.ts',
  // The radio switch notice (2026-10-27): born migrated. The radio name, the band and the routing
  // mode name in it are data.
  'useRadioSwitchNotice.ts',
  // The one-time UI-scale prompt on a scaled display: born migrated. The percentages are data.
  'useScaleFitNotice.ts',
  // The under-the-comfort-floor hint (a window too small even at the smallest scale): born migrated.
  'useBelowFloorHint.ts',
  // The one-time zoom reset on the redesigned layout's first launch: born migrated. The percentage is data.
  'useZoomResetNotice.tsx',
  // The first-contact walk-through and the experience answers (2026-10-27): born migrated. The TX
  // buttons' names in the walk are the strip's own untranslated labels, quoted as data.
  'components/FirstContactWalk.tsx',
  'settings/experience.ts',
  // The gear's name, "<tab> settings" (2026-11-24): born migrated. A mode tab's name is a mode name,
  // the same word in every language, and is quoted from the registry as data.
  'settings/gear.ts',
  // The Settings section list (2026-11-25): born migrated; its rows are the panel's own legends and
  // titles, read from the page as drawn.
  'components/SettingsSectionList.tsx',
  // Settings ▸ App ▸ Shared station log (2026-11-30): born migrated. The contact line's call, band
  // and UTC time are data.
  'components/SharedLogSettings.tsx',
  // The shared log's pill among the NOW chips and its line in the Logbook (2026-11-30): born migrated.
  'features/sharedLogStatus.tsx',
  'components/ContestView.tsx',
  'components/ContestOperators.tsx',
  // The activator's pane and its Stop checklist (2026-10-25): born migrated.
  'components/ActivationPane.tsx',
  'components/ActivationOverDialog.tsx',
  'features/activationExport.ts',
  'features/potaActivation.ts',
  // The contest logger window (2026-10-10): born migrated — its one string is a catalog key; the
  // modes it logs under are ADIF mode names, tokens.
  'components/ContestLogger.tsx',
  // The contest screen window and the line left in its place (2026-10-12): born migrated — every
  // string is a catalog key; the screen it hosts is ContestView, above.
  'components/ContestScreenWindow.tsx',
  'components/ContestOverDialog.tsx',
  // The contest setup (2026-10-26): born migrated — every string is a catalog key; contest names,
  // Cabrillo tokens and UTC times are invariant tokens.
  'components/ContestSetupWizard.tsx',
  // The contest pick list, the setup's pick step as its own component (2026-12-11): born migrated.
  'components/ContestPickList.tsx',
  'components/ContestPicker.tsx',
  'features/contestPick.ts',
  // The contest setup's quiet line, split from it so a panel draws the line without the setup.
  'components/ContestSoon.tsx',
  // The Calendar screen and its reminder: born migrated; the contests' names and rules are data in English.
  'components/CalendarView.tsx',
  'components/CalendarReminder.tsx',
  'features/calendar.ts',
  // The board control (which board a screen shows, Boards ▾): born migrated. A board's name is the operator's own.
  'components/BoardControl.tsx',
  'components/boardActions.ts',
  // Edit mode (the session, the bar over the section tabs, the layer over a board): born migrated. The grip, the
  // arrows and the ✕ are glyphs, each with its name in the catalogue.
  'components/boardEditSession.ts',
  'components/BoardEditBar.tsx',
  'components/BoardWindow.tsx',
  'features/boards/BoardEditLayer.tsx',
  'features/boards/BoardPalette.tsx',
  'features/boards/BoardHandles.tsx',
  'features/boards/BoardSizeDialog.tsx',
  'features/boards/BoardDrag.ts',
  'features/widgets/palette.ts',
  // Build your own contest (2026-11-14): born migrated — every string is a catalog key; the operator's
  // contest names and captions are data, mode names and WSJT-X's message names invariant tokens.
  'components/CustomContestBuilder.tsx',
  // …and the operator's own contests (2026-11-14): the builder's menu words and the typed values' captions.
  // WSJT-X's message names are its own, invariant tokens held as a named constant.
  'features/customContests.ts',
  // The radio setup (2026-10-27): born migrated — every string is a catalog key; radio names,
  // band tokens, model names, ports and the routing mode names are data or invariant tokens.
  'components/RadioSetupWizard.tsx',
  // The first-run journeys (2026-10-28): born migrated — every string is a catalog key; the
  // logbook services' names and accounts are data from the backend.
  'components/WizardServices.tsx',
  'settings/journeys.ts',
  // What keeps a contest from starting, moved out of ContestView beside it: catalog keys only.
  'features/contestStart.ts',
  'components/ContestScoreChip.tsx',
  'components/ContestStats.tsx',
  'features/contestStatsCard.ts',
  // Winter Field Day's objectives checklist: born migrated — every word is a catalog key, and
  // the objective names are the sponsor's own worksheet names, invariant like the bonus names.
  'components/WfdObjectivesSection.tsx',
  // The contest slot captions (2026-09-17): born migrated — the entry strip and the contest
  // log table read one table of catalog keys; a slot id it has no caption for is a token.
  'features/contestSlots.ts',
  'features/contestLocation.ts',
  'features/contestUnsaved.ts',
  'features/contestSpotMarks.ts',
  // The work-in buttons' words (Work this contest in CW / Phone / RTTY): born migrated.
  'features/contestWorkIn.ts',
  // The warn-only FD advisories (2026-08-29): born migrated — its two banner/header
  // chips are catalog keys from birth; the mode names, event names and assistance-source
  // labels it interpolates are invariant tokens.
  'components/FdAdvisories.tsx',
  'components/ContestCalendarPane.tsx',
  'fdEvent.ts',
  // Batch 7 (2026-08-18) — the Satellites section, the Connect Passes pane and the nine
  // composers behind them. One 3,900-line planning surface plus nine small modules, and the
  // units rule lands on the SKY and the DIAL: bird names, NORAD ids, TLE epochs, every
  // uplink/downlink frequency and offset, the SatNOGS transponder descriptions with their
  // per-leg mode names, azimuths, elevations, ranges, altitudes and the compass letters all
  // stay in the code, as do the mode names the radio binding prints (MODE_FM/MODE_SSB), the
  // NORAD label and the passband plot's centre tick. Two things this batch proves the earlier
  // ones did not: an INSTRUMENT can have text that is not prose — the sky dome's `az 143°`
  // plates are sized from the string by viewBox arithmetic, so they are tick labels and are
  // deliberately not migrated — and a module-level LABEL TABLE with a wire value beside every
  // label (`satVfo.ts`, read by two components) migrates through getters exactly as
  // `needVisuals.ts` did, so Settings ▸ Radio reads it unchanged. It also carried the tree's
  // heaviest run of mid-sentence conditionals: the Doppler row's six states, the badge's
  // four, the readiness rail's uplink offers and the TX-sideband note are each ONE entry with
  // the variable clause interpolated.
  'components/SatellitesView.tsx',
  'features/satHealth.ts',
  'features/satLane.ts',
  'features/satVfo.ts',
  'features/satAlarm.ts',
  'features/issAutoArm.ts',
  'features/tleMessages.ts',
  'features/elementBands.ts',
  'features/satPassAlert.ts',
  'components/prop/SatPassesPane.tsx',
  // Batch 8 (2026-08-18) — memories, recall and radio programming. The densest UNITS surface
  // of the low-risk half: every string on these screens sits beside a dial frequency, a step,
  // a CTCSS tone, an offset or a band name, and all of those stay in the code — as do the
  // rig-model names in the Program section's "Max name" list (FT-60, Baofeng, Yaesu, Anytone
  // are tokens exactly as a callsign is), the mode and CTCSS datalists, and the `value` of
  // every <select>, whose LABEL moved while the stored token did not. Three things this batch
  // settles that the earlier seven did not. A string can be operator-visible AND legally
  // fixed: the two repeater directories' attribution lines are written verbatim into the
  // exported CSV as well as shown in the footer, so they are constants, not entries. A
  // FILE NAME must not be built from a translated word — the export slug is invariant now,
  // because the old ASCII squeeze would have reduced a non-Latin view name to
  // `nexus-memories-.csv`. And a name spliced into "Search …" was replaced by one whole
  // placeholder per view: lower-casing a translated noun is wrong wherever nouns capitalise.
  // The five hand-rolled plurals in MemoriesView became `{{count}}` entries; the two-count
  // reports (imported/skipped, added/refreshed, saved/already-there) are one entry per count.
  'components/MemoriesView.tsx',
  // Its list-or-type-your-own picker, which Log QSO's Band and Mode share.
  'components/ChoiceSelect.tsx',
  // The question the Logbook's own window asks before it closes.
  'features/askBeforeClose.ts',
  'components/RadioProgView.tsx',
  // Program's map (2026-10-02): born migrated; its canvas writes only data (hearham's callsigns,
  // place names, a formatted distance), never a word.
  'components/RepeaterMap.tsx',
  'components/MemoryStrip.tsx',
  'components/RecallPanel.tsx',
  // The recall card's ⤢ box (2026-11-13): born migrated.
  'components/RecallCardPopover.tsx',
  'components/BandPicker.tsx',
  'components/BandStrip.tsx',
  'components/FrequencyControl.tsx',
  'components/BandMenu.tsx',
  'bandConditions.ts',
  'components/RadioPicker.tsx',
  'components/RadioSwitcher.tsx',
  'rigFormChecks.ts',
  // The TCI connection's screen helpers (2026-10-20): the status line Find TCI server writes, and
  // the dialect choices, whose labels are the programs' and radios' own names.
  'tci.ts',
  // Batch 13 (2026-08-19) — Settings ▸ Radio's audio half (Audio, Headphone monitor,
  // Satellite Doppler, Orbital elements, Rotator) and the SETUP WIZARD, migrated together
  // because the wizard's steps ARE those settings: two surfaces asking the same question in
  // two wordings is how the pair drifted before, and one catalog now holds both. The units
  // rule lands on the HARDWARE here — sound-card device names, sample rates, the dB and ×
  // gain readings, every baud rate, rotator model names and Hamlib model numbers, azimuth and
  // elevation degrees, Keplerian element sources and epochs, and the grid EXAMPLES
  // (WIZARD_EXAMPLES) all stay in the code. Two things this batch
  // settles: a CONFIGURATION control on the transmit path is not a transmit control — Tx
  // Power's drive slider moved exactly as PTT Method did in batch 12, while `SetupHealth`'s
  // Prove TX, which really does key a carrier, did not (see PARTIAL below); and the wizard's
  // 13 mid-sentence conditionals are each ONE entry with the variable clause interpolated
  // whole.
  'components/SetupWizard.tsx',
  // The words of a detected USB device, for the wizard and Settings both.
  'components/detectedRigs.tsx',
  'components/QuietUsbDevices.tsx',
  // Batch 14 (2026-08-19) — the Connect board with its pane grid, the Tempo conversation,
  // and APRS. The densest CONCATENATION surface in the tree: `paneFormat.ts`'s Basic lines
  // and APRS's two health chips were sentences assembled from conditional fragments, and
  // every one of them is ONE catalog sentence now with the data interpolated — the
  // selection line's optional heading and band, the space-weather line's flare and blackout
  // (four whole sentences, not a stem plus two tails), the wrong-frequency verdict's three
  // wordings, the failed-checksum message with its headroom advice, and the APRS-IS feed's
  // four states with their iGate clause. Two things this batch settles. A REGISTRY OF PANES
  // migrates exactly as a registry of badges did (batch 3): `panes.tsx` resolves each pane's
  // name through a getter, so PaneFrame and the picker read it unchanged. And a frequency
  // inside a sentence is a bug the catalog guard already refuses: the 6 m Es calling
  // frequency and the North American APRS channel are constants in their components now,
  // interpolated into the message rather than written in it. The units rule lands on the
  // PACKET here — callsign-SSIDs, symbol codes, digipeater paths (WIDE1-1), positions,
  // grids, courses, speeds, altitudes, dBFS levels and every dial reading stay in the code,
  // as do the CQ line Tempo puts on the air, the operator's own macros, the Winter Field Day
  // chip, and the two intent chips named for a programme and a band (POTA/SOTA, 6m/VHF).
  'components/ConnectView.tsx',
  'components/connect/PaneFrame.tsx',
  // A pane's ⋯ menu (2026-09-29) — born migrated: its A− / A+ are glyphs, every word a catalog key.
  'components/connect/BoxMenu.tsx',
  'components/connect/RailHandles.tsx',
  'components/connect/panes.tsx',
  'components/connect/paneFormat.ts',
  // Connect's Spots box, born migrated: its one status line is the Phone pane's own.
  'components/connect/SpotsBox.tsx',
  'components/connect/NeededBox.tsx',
  // The Getting Out list and its sort bar, born migrated: every chip a catalog key.
  'components/connect/GetoutList.tsx',
  'components/Conversation.tsx',
  'components/Composer.tsx',
  'components/MessageBubble.tsx',
  'components/FreetextMeter.tsx',
  'components/AprsStationCard.tsx',
  // Batch 15 (2026-08-19) — the shell: its chrome, the navigation rail, the ⊞ panel menu,
  // and the two registries whose words reach Settings and the wizard. The first batch whose
  // surface is what sits BETWEEN the cockpits, so it is where the vocabulary split is
  // widest: a section named for a MODE keeps its name in the code (CW, Phone, RTTY, PSK,
  // SSTV, APRS, FT, Tempo, TempoFast/TempoDeep), as do the ones named for an EVENT or a
  // PROGRAMME (Field Day, POTA / SOTA), the Q-code in the mode badge, the three feed names
  // the Now-Bar pills carry (Cluster, Phone, PSKR), and the link report's own field names
  // and unit symbols (RV, dT, MHz, Hz — LINK_TOKENS). Everything around them moved.
  //
  // Three things this batch settles that the fourteen before it did not. A REGISTRY OF
  // FEATURES migrates exactly as a registry of badges did (batch 3): `registry.ts` and
  // `profiles.ts` resolve each label, one-liner and blurb through getters, so SettingsPanel,
  // the wizard and RevealNudge read them unchanged — the single consumer line that did move
  // is the Features tab's category HEADING, which the batch-9 comment beside it said would
  // move when this registry did. A file whose SOURCE a test parses moves its guard with it:
  // `App.logtoast.test.ts` looked for the literal 'Logged QSO' inside the handler and now
  // follows the key, asserting exactly what it asserted before. And the Now-Bar's connector
  // pills were the batch's concatenation: six states each assembled from a stem, an optional
  // age clause and an optional host suffix, and each is ONE catalog sentence now — including
  // the two forms of "retrying", because "retrying" and "retrying, last event 4m ago" are
  // two statements and not a stem plus a tail.
  //
  // Nothing on a transmit path moved. App.tsx owns the halt_tx / TX-enable wiring and the
  // Esc bindings, PanelsMenu renders the ⊞ vocabulary the stop line is defined against, and
  // CockpitPaneFrame's header states the rule — but none of the three renders a stop
  // CONTROL: what moved here is menu entries, pane titles and the failure toasts those
  // handlers raise, no one of which any stop-line sweep can see. The Tempo header's drive
  // slider moved on the batch-13 ruling (a configuration control on the transmit path is not
  // a transmit control) and its ▲ TX indicator, a state token, did not move at all.
  'App.tsx',
  'DetachedPanel.tsx',
  'shell/ShellNav.tsx',
  // The shell (the global bar's areas, the side stage's host, the "what moved" guide and its rows).
  'shell/areas.ts',
  'shell/AppShell.tsx',
  'shell/SideStage.tsx',
  'shell/AreaMenu.tsx',
  'shell/whatMovedRows.ts',
  // Look and feel (2026-11-30) — born migrated: the wizard's step.
  'components/WizardLook.tsx',
  // The welcome screen — born migrated: the one screen an operator who knew the previous layout is
  // shown once, its rule and the lines of what changed on this computer.
  'shell/Welcome.tsx',
  'shell/BetaAsk.tsx',
  'shell/welcomeRule.ts',
  'shell/welcomeChanges.ts',
  'components/NowBar.tsx',
  'components/TempoHeader.tsx',
  // CockpitHeader.tsx (graduated 2026-10-02). It sat on PARTIAL for the four
  // transmit controls it drew for six cockpits — the latch, Tune, ATU and Stop TX — and for the
  // passive TX pill that rendered the latch. All five left it for the TX strip under the scope
  // (`CockpitTxStrip.tsx`, which takes its place on PARTIAL for exactly that deferral), so what
  // is left is migrated: the CAT pill's two plates are named constants.
  'components/CockpitHeader.tsx',
  'components/PanelsMenu.tsx',
  'components/ThemeSwitcher.tsx',
  'features/skins.ts',
  // The question at the start when the log's folder is gone — born migrated. Nothing transmits behind it.
  'components/LogFolderAsk.tsx',
  // The decode highlighting list — born migrated.
  'components/SettingsHighlights.tsx',
  'components/PalettePicker.tsx',
  'components/Toasts.tsx',
  // Splitter.tsx and SplitterSeam.tsx sat here until PaneSeam replaced both (layout L1).
  'components/PaneSeam.tsx',
  // APRS's station list width divider (layout L7): born migrated, its name is the caller's.
  'components/AprsRailSeam.tsx',
  'components/LinkPill.tsx',
  'components/panes/CockpitPaneFrame.tsx',
  // ⊞ Panels ▸ Arrange (layout L3): born migrated; the panes' names are the cockpit's.
  'components/panes/ArrangePanes.tsx',
  // Phone's left side (2026-10-03): born migrated; its two names are the caller's.
  'components/panes/LeftSide.tsx',
  // A box in a cockpit (2026-10-07): born migrated; the entries' names are the Conditions boxes'.
  'components/panes/CockpitBox.tsx',
  // A pane dragged by its title (2026-10-08): born migrated; the panes' and places' names are the cockpit's.
  'components/panes/PaneDrag.tsx',
  'features/profiles.ts',
  'features/registry.ts',
  // Batch 18 (2026-08-19) — the Operate cockpit: its header, the waterfall strip, the two
  // decode panes, the Call Roster and the WSJT-X Tx1–Tx6 message machine. THE FIRST BATCH OF
  // THE TRANSMIT HALF, and the line it draws is the point: a cockpit is not a transmit
  // control, and neither is a pane that starts a transmission — the decode panes and the
  // roster start a QSO on a double-click and their strings moved normally, exactly as the ⊞
  // menu entry for a sender did in batch 15. What did NOT move is in `OperateQsoStrip.tsx`,
  // which is on PARTIAL below for four controls and nothing else.
  //
  // The units rule lands on the DIAL AND THE DECODE here: every callsign, grid, entity,
  // state, band, mode, tier, SNR/dB report, DT in seconds, audio offset in Hz, dial and split
  // frequency, bearing, distance, slot count and UTC stamp on these screens is data and stays
  // in the code — as do the vocabularies each file gathers as named constants (DECODE_TOKENS,
  // ROSTER_TOKENS, and OperateCockpit's HOUND/SPLIT/Native/Companion/Rx/Tx/Hz). Two things
  // this batch settles that the seventeen before it did not. A backend WORD an operator reads
  // beside a button of ours is a token, not prose: `radio.sourceLabel` is interpolated into
  // the signal-source tooltip, so `Native` and `Companion` on the buttons stay as written or
  // the button and the readout beside it would disagree. And an ARIA row label assembled from
  // optional appositives — the decode row's country and heading, the roster row's grid, need,
  // worked and working-now — is ONE entry per row with each clause interpolated whole,
  // carrying its own separator, rather than six variant sentences or a glued string.
  'components/OperateCockpit.tsx',
  // The Rx/Tx Hz entry, moved out of OperateCockpit when JS8 took it too (#448); its Rx/Tx/Hz
  // tokens moved with it.
  'components/DfField.tsx',
  // The Tx1–Tx6 message machine, moved out of OperateCockpit for FT's dock; its refusals moved with it.
  'components/useFtTxMachine.ts',
  // FT's dock: the Tx1–Tx6 rows re-housed; their tokens as TxPanel's.
  'components/FtDock.tsx',
  'components/CqWordPicker.tsx',
  // FT's screen in its board frame: the board tools (the layout picker, the map, the pop-out), as the cockpit drew them.
  'components/ftScreen.tsx',
  'components/OperateDecodes.tsx',
  'components/OperateRoster.tsx',
  'components/TxPanel.tsx',
  // Batch 20 (2026-08-19) — the CW cockpit. ONE file of the transmit half that graduates
  // straight to MIGRATED rather than to PARTIAL, and that is the batch's finding: CW's
  // stop-line census is Stop TX (→ stopCw + haltTx), Tune and Esc, and NOT ONE OF THEM HAS
  // A STRING IN THIS FILE — the first two are drawn by `CockpitHeader` (deferred there,
  // with the RTTY/SSTV latch) and Esc is a window keydown with no element at all. So the
  // file has nothing to defer: the F-key macros and the send bar are SENDERS (the batch-18
  // ruling), and the keyer back-end, speed and pitch controls are CONFIGURATION on the
  // transmit path, which moves exactly as PTT Method and the drive slider did (batch 13).
  // `stop-line.test.tsx` was re-run for the CW case, which finds both controls by
  // accessible name in the header this file does not own.
  //
  // The units rule lands on the KEY AND THE DIAL: every WPM figure, sidetone pitch, filter
  // width, scope span and reference level, dial reading, callsign, RST and bearing stays in
  // the code, as does the vocabulary the file gathers as constants (CW, the WPM/dB/dBm
  // units, the rig's own DSP/NR/AGC/BW group names, CAT and WinKeyer — a protocol and a
  // product — and the SPLIT ▲/REC plates), the macro TEXTS with their {MYCALL}/{RST}/{NAME}/
  // {EXCH} tokens, the ± zoom presets and every <select> value.
  //
  // Two things this batch settles that the nineteen before it did not. A LABEL TABLE THAT
  // ANOTHER TEST PARSES OUT OF THE SOURCE moves its guard with it: `docs-match-code.test.ts`
  // reads DEFAULT_MACROS out of this file (and the contest and Field Day sets out of
  // features/esmRoles.ts) and compares the captions with
  // the tables docs/guide/cw.md publishes, so the captions that are WORDS now carry a
  // `labelKey` and that guard resolves it through this catalog — asserting exactly what it
  // asserted before (proved by drifting one entry and watching both doc rows go red). And a
  // MEASUREMENT PLATE beside a translated one is computed, not written in the catalog: the
  // scope sub-plate's fed span in MHz is assembled in the component and the audio view's
  // word is the only entry, the same split the AI decoder's 400–1200 Hz window and the BW
  // nudge's ±50 Hz take inside their sentences.
  'components/CwCockpit.tsx',
  // The CW turn cue (2026-10-21) — born migrated: the lamp's words, its pace hint and what a screen
  // reader hears are all the catalog's (`cw.turn.*`, `cw.pace.*`); only its glyphs are in the code.
  'components/CwTurnLamp.tsx',
  'features/cwTurn.ts',
  // The CW zero-beat indicator (2026-08-28) — born migrated, so it never joins the
  // un-migrated backlog. Its only invariants are `Hz` and the signed offset it formats.
  'components/ZeroBeat.tsx',
  // Batch 22 (2026-08-19) — THE SHARED COCKPIT FURNITURE, and the last batch of the phase. The
  // instruments every cockpit hangs on the same frame: the dial readout, the tuning strip, the
  // rig scope and the FT wide graph, the RX and TX meters, the MSK144 Fast Graph, and the
  // rotator's strip and pane. None of these is a transmit control — they read, they draw, and
  // the two ■ buttons among them stop a MAST and a satellite track, never an over — so all
  // eight files graduate straight to MIGRATED. The two files that DO draw transmit controls,
  // `CockpitHeader.tsx` and `TopBar.tsx`, are on PARTIAL below and are the reason this batch
  // was ordered last.
  //
  // The units rule lands on the INSTRUMENT: the formatted dial and every digit's decade, the
  // tuning steps and RIT/XIT offsets, the scope's three window widths and its S-units, the
  // waterfall's spans and its `dBr` legend, every meter reading in SWR/percent/watts/dB, and
  // every azimuth in degrees are measurements and stay in the code — as do the vocabularies
  // each file now gathers as named constants (`dB`/`dBr`, `FLEX RF`/`CI-V RF`, the `DIAL`,
  // `SAT` and `ROTOR` plates, the four TX meter names, `RIT`/`XIT` and the VFO letters).
  //
  // Three things this batch settles that the twenty-one before it did not. TEXT DRAWN ON A
  // CANVAS is not automatically a tick label: the waterfall's frequency axis and its scrollback
  // time tape are measurements and stayed, while the ⏸ PAUSED chip beside them is a state
  // message and moved — the test is whether the string says something or measures something.
  // A CONTROL THAT STOPS SOMETHING THAT IS NOT A TRANSMISSION is an ordinary control: the Rotor
  // pane's ■ STOP and the strip's two ■ buttons halt the mast, the satellite track and a
  // transponder hold, no sweep looks for them, and their words moved with everything around
  // them. And a DEFAULT PROP VALUE that is prose resolves as a parameter default (`label =
  // t(…)`), which is evaluated on every render — a module constant would freeze the first
  // locale loaded, which is the same trap `RF_SPANS` documented in batch 20.
  'components/FrequencyReadout.tsx',
  // The filter width and the notch, typed on their strips (#674), born migrated.
  'components/HzEntry.tsx',
  'components/FilterWidthEntry.tsx',
  'components/TuningStrip.tsx',
  'components/PhoneScope.tsx',
  // The CW and Phone scope head's RF / Audio / Both chip (2026-11-04), born migrated.
  'components/ScopeViewChips.tsx',
  'components/RfScopePane.tsx',
  'components/RttyTuningScope.tsx',
  'components/Waterfall.tsx',
  // The scope's ⚙ strip, migrated from birth: its only literals are the window widths and the
  // averaging times, measurements held as named constants.
  'spectrum/ScaleStrip.tsx',
  'components/FastGraph.tsx',
  'components/LevelMeter.tsx',
  'components/LiveMeters.tsx',
  // The Phone S-meter. Migrated from birth: the only literal is the scale's name `S`, held as
  // a named constant exactly as this file's sibling `TxMeters.tsx` holds its four.
  'components/SMeter.tsx',
  'components/TxMeters.tsx',
  // The needle faces TxMeters draws in place of its PO, ALC and SWR bars (#343). Born migrated: the
  // meter names arrive from TxMeters' constants, the rest is through `t()`.
  'components/TxNeedles.tsx',
  // The Phone cockpit's Sub receiver strip (dual-receiver radios). Migrated from birth: its
  // only bare literals are the rig's own plate `SUB` and the em dash for a value not known,
  // both held as named constants.
  'components/SubReceiverStrip.tsx',
  'components/RotorStrip.tsx',
  // The strip's point-at handler as the cockpits wire it: migrated from birth, every word a key.
  'components/rotorPointAt.ts',
  'components/prop/RotorPane.tsx',
  'components/prop/AmpPane.tsx',
  // The amplifier's cockpit strip — fully catalogued from the start. Its only bare literals are
  // the same invariant tokens AmpPane carries (the unit symbol W, the em dash for an absent
  // reading) plus the ◀/▶ glyphs, which are direction and not prose: both carry a translated
  // aria-label, because an arrow names nothing to a screen reader and this one moves a kilowatt.
  'components/AmpStrip.tsx',
  // JS8's compose box as JS8Call 3.0.3 has it (the pills and word suggestions in the box, the
  // REPLY/SNR/INFO/STATUS buttons and the Saved menu, and their Settings) — migrated from birth. The
  // command words, REPLY, the CQ forms and the macros are the mode's tokens. None of it stops a
  // transmission: the buttons are senders, like Send.
  'components/Js8ComposeBox.tsx',
  'components/Js8ComposeActions.tsx',
  'components/Js8ComposeSettings.tsx',
  // Parsec presence mode's words (the Settings readout, the status-lane stop report) — migrated
  // from birth. The station sends tokens; every sentence is here, from the catalog.
  'features/parsecPresence.ts',
  // The words for a file the station could not read and kept — migrated from birth. The station
  // sends a store token and a path; every sentence is here, from the catalog.
  'features/keptFiles.ts',
  // The words for a contact another program logged into Nexus (the toast, the via mark) —
  // migrated from birth. The program's name passes through as the station sends it.
  'features/logIntake.ts',
  // The transmitter alarm's banner — migrated from birth. The alarm's own words are the
  // station's and pass through as the CAT status's do; everything around them is catalogued.
  'components/TxAlarmBanner.tsx',
  // The status-lane report of a slot over the radio would not key — migrated from birth. The
  // radio's own answer passes through as data; the sentence around it is from the catalog.
  'features/slotKeyRefused.ts',
  // …and of a slot over whose unkey the radio did not take — migrated from birth, the same way.
  'features/slotUnkeyFailed.ts',
  // …and of a slot over the station ended when its audio stopped reaching the radio — migrated
  // from birth.
  'features/slotAudioLost.ts',
  // …and of a chosen WSJT-X source whose port could not be opened — migrated from birth. The
  // address and the system's own error pass through as data.
  'features/companionNotOpened.ts',
  // …and of a change the log has not taken yet — migrated from birth.
  'features/logSave.ts',
  // …and of an FT8/FT4 over the station dropped because the radio keyed it after its period had
  // ended — migrated from birth. How late passes through as data.
  'features/slotOverDropped.ts',
  // …and of a PTT press the station kept off the air for the radio's DAX — migrated from birth.
  'features/pttRefused.ts',
  'features/pcMic.ts',
  // …and of a voice-keyer message the station dropped before the radio took DAX — migrated from
  // birth.
  'features/voiceDropped.ts',
  // …and of a clock repair holding transmit — migrated from birth.
  'features/clockRepairHold.ts',
  // …and of a radio not answering CAT or a service that will not connect — migrated from birth.
  'features/connectionNotices.ts',
  // …and of a TX On the sign-in hold refused — migrated from birth.
  'features/swrStop.ts',
  'features/txOnHeld.ts',
  // …and of an ATU press that came to nothing after the button accepted it — migrated from birth.
  'features/atuFailed.ts',
  // …and the start's notice that windows were moved to this screen, their monitor not connected — migrated from
  // birth.
  'features/windowReopen.ts',
  // …and the headline for the station's audio-error line, by the kind the station names —
  // migrated from birth. The sentence passes through as data.
  'features/audioError.ts',
  // Enter Sends Message's step table — migrated from birth. It holds no sentence: its reasons
  // are typed, and the strip words them from the catalog.
  'features/esm.ts',
  // …and its role tables, the same way. A macro text is an on-air token, never prose.
  'features/esmRoles.ts',
  // …and its words: a step's name and one sentence per reason, all from the catalog — migrated
  // from birth, with CQ, TU and AGN held as the on-air constants they are.
  'features/esmWords.ts',
  // …and Settings' role picker for one macro set — migrated from birth; a key name is a token.
  'components/EsmRolePicker.tsx',
  // …and what a cockpit hands its contest strip, which holds no sentence at all, and the TX
  // dock's ESM plate — both migrated from birth; ESM, N1MM's name for it, is held as a token.
  'features/esmHost.ts',
  'components/EsmPlate.tsx',
  // What the radio reports beside Tune while Tune is the Flex radio's own carrier — migrated from
  // birth.
  'components/RadioTuneNote.tsx',
  // JS8's heartbeat controls (HB NET, HB and its menu, what holds an HB ACK back) and their
  // Settings switches — migrated from birth; HB and HB NET are the mode's tokens. Neither stops a
  // transmission: HB off cancels a schedule, and "Send heartbeat now" is a sender.
  'components/Js8Heartbeat.tsx',
  'components/Js8HeartbeatSettings.tsx',
  // JS8's "Store message…" box and the Inbox's notes of what a cap removed — migrated from birth.
  'components/Js8StoreMessage.tsx',
  'components/Js8InboxDropped.tsx',
  // …and the note on a held message's Inbox row that it is too long to hand over at this speed —
  // migrated from birth; the speed's name is the mode's token.
  'components/Js8InboxTooLong.tsx',
  // JS8's frequencies and band schedule (Settings) and its waterfall controls (the decode filter,
  // QSY to centre) — migrated from birth.
  'components/Js8FrequencySettings.tsx',
  'components/Js8WaterfallControls.tsx',
  // The JS8 lists as JS8Call 3.0.3 draws them — the RX pane, Band activity, the call list, the Inbox,
  // their menus, the add-a-station dialog and their Settings — migrated from birth. Calls, offsets,
  // reports, the received text and the marks (✕ ⚑ ★ ☎ ⚟ ♢) are data or glyphs.
  'components/Js8RxPane.tsx',
  'components/Js8BandActivity.tsx',
  'components/Js8CallList.tsx',
  'components/Js8InboxPanel.tsx',
  'components/Js8AddStation.tsx',
  'components/Js8ListMenu.tsx',
  // #346 — the Call Roster's and Band Activity's row menu, migrated from birth.
  'components/CallRowMenu.tsx',
  // Right-click to copy: the page's right-click menu and the Copy row every right-click menu gains. Migrated from birth.
  'components/TextMenu.tsx',
  'components/ui/rightClickCopy.tsx',
  'components/js8ListMenus.ts',
  'components/Js8ListsSettings.tsx',
  // Settings ▸ Digital ▸ JS8's JS8Call API switches and ports — migrated from birth.
  'components/Js8ApiSettings.tsx',
  // Settings ▸ Radio ▸ Transmit limits & sharing ▸ Share by TCI: the TCI server's switches, port
  // and connected programs. Migrated from birth; the addresses it shows are data.
  'components/TciServerSettings.tsx',
  // The voice keyer's Delete and its Undo window — migrated from birth.
  'features/voiceDelete.ts',
  // The ATU button's menu, "Switch tuner out" (#344) — migrated from birth.
  'components/AtuSwitchOutMenu.tsx',
  // "My bands" (#588): the band's own menu, the boards' band chips and the Settings ▸ Station row —
  // migrated from birth. Band names are invariant tokens.
  'components/BandHideMenu.tsx',
  'components/BandFilterChips.tsx',
  'components/HiddenBandsNote.tsx',
  'components/SettingsMyBands.tsx',
  // Settings ▸ Digital ▸ JS8's colours and fonts (JS8Call's UI tab) — migrated from birth. The samples'
  // calls, offsets and reports are data.
  'components/Js8PaneStyleSettings.tsx',
  // The JS8 sounds from any screen, and a sound file's notice when it cannot play — migrated from birth.
  'components/Js8SoundPlayer.tsx',
  'features/js8Sounds.ts',
  // The Phone/CW radio widgets (features/widgets/radio): born migrated. The meter names (S, PO, SWR, ALC,
  // COMP), CW, SP, LP, AZ and the delta sign are the instruments' own tokens, written as constants; every
  // reading is a measurement built there.
  'features/widgets/radio/MeterBars.tsx',
  'features/widgets/radio/NeedleMeter.tsx',
  'features/widgets/radio/FilterShape.tsx',
  'features/widgets/radio/BandPlanBar.tsx',
  'features/widgets/radio/BandButtons.tsx',
  'features/widgets/radio/CompassDial.tsx',
  'features/widgets/radio/radioWidgetEntries.ts',
  // The digital frames (features/widgets/digital; components/DigitalStrip, KeyboardDock): born migrated. The frame
  // panes' own words are their cockpits'; the dock's Set and Form buttons are KeyboardDock's.
  'features/widgets/digital/digitalFrame.tsx',
  'features/widgets/digital/digitalBoards.tsx',
  'components/DigitalStrip.tsx',
  'components/KeyboardDock.tsx',
  'components/AprsDock.tsx',
  // The Phone and CW frames (features/widgets/radio/radioFrame, radioBoards; components/radioScreen): born migrated.
  // The frame panes' own words are their cockpits'; the voice keyer's fold button is radioScreen's.
  'features/widgets/radio/radioFrame.tsx',
  'features/widgets/radio/radioBoards.tsx',
  'components/radioScreen.tsx',
  'components/VfoBPanel.tsx',
  // A screen in a window of its own, and what a window that shows the Logbook holds for it.
  'features/popOutScreens.ts',
  'features/logbookHost.ts',
]

/**
 * Files where ONE SECTION is migrated and the rest is not.
 *
 * They are scanned for KEYS (so the catalog checks below see the entries they use) but NOT
 * for hardcoded strings, because the un-migrated remainder of the file is still English by
 * design. `SettingsPanel.tsx` is 9,000 lines: its Spots & Alerts and Contesting sections were
 * migrated with the panels they configure, batch 9 (2026-08-19) took the SHELL — the panel
 * chrome, the tab rail, Save, the toasts/confirms its handlers raise — plus the whole
 * Appearance tab (Workspace + Features + Accessibility), batch 10 (2026-08-19) took the
 * Logging & Connectors sections down to the Confirmations fieldset: Connections, Worked-before
 * (B4) & dupes, Integrations & Feeds with its Antenna gain disclosure, DXKeeper, N3FJP, N1MM+,
 * the LoTW users list and the callsign→state database, and batch 11 (2026-08-19) took
 * Confirmations itself — LoTW, eQSL, QRZ, HamQTH, ClubLog, HRDLog, RepeaterBook and
 * Cloudlog/Wavelog. Batch 12 (2026-08-19) took the first three sections of the Radio tab —
 * the dual-radio roster with its band coverage and band+mode routing table, Profiles, and Rig
 * & CAT down to Test CAT, Advanced included — and batch 13 the rest of that tab's audio half:
 * Audio, Headphone monitor, Satellite Doppler, Orbital elements and Rotator. Batch 16
 * (2026-08-19) took the Digital tab: the FT8/FT4 section's Logging Behavior, Decoder and
 * Station Housekeeping sub-groups, and the six weak-signal mode sections after it (JT65,
 * MSK144, Beacons — WSPR & FST4W, FST4, Q65, Quick-reply macros). Batch 17 (2026-08-19) took
 * the rest of the per-mode surface: the whole Phone tab, the whole CW tab (keyer, keying
 * ports, CW ID and the F-key macro editor with its role table and its two profile prompts),
 * and the Digital tab's RTTY, PSK, SSTV, APRS and Working Frequencies sections. Batch 22
 * (2026-08-19) took Transmit limits & sharing — the band-edge tones, the per-mode power caps,
 * the setup backup and the CAT-broker sharing block with its foreign-PTT permission, all of
 * them transmit POLICY and station plumbing rather than a control that keys or stops an over.
 * Putting the file on MIGRATED would report the tabs still to come; leaving it off entirely
 * would make every key those sections use look like an orphan.
 *
 * ⚠️ AND THE DIGITAL TAB IS THE OTHER REASON THIS FILE CANNOT GRADUATE YET, on the same
 * ruling that keeps `SetupHealth.tsx` below: the FT8/FT4 section's first two sub-groups,
 * "Transmit & Sequencing" and "Auto-CQ & Caller Selection", are the FT-mode TX / timing /
 * QSO-management surface. Their labels, hints and accessible names stay written in the panel
 * until the transmit-path batch moves them with the stop-line sweeps re-run — WSJT-X parity
 * there is a compatibility contract, and it cannot be verified in CI.
 *
 * `SetupHealth.tsx` is here for a DIFFERENT and much narrower reason, and it is the only kind
 * that may be added: every string in it is migrated except one CONTROL — Prove TX, which keys
 * a bounded tune carrier. Transmit-path controls and their accessible names move in their own
 * batch, with the stop-line sweeps re-run, so the button's label, its tooltip and the consent
 * prompt in front of it stay as written and the file cannot be clean yet. It graduates to
 * MIGRATED the moment that batch lands; nothing else is deferred in it.
 *
 * `AprsCockpit.tsx` (batch 14, 2026-08-19) is here for exactly that reason and no other:
 * every string in it is migrated except the TX On/Off ARM LATCH — its label and its two
 * tooltips. That latch is APRS's one stop control (turning it off stops a beacon on the air and
 * drops what is still queued), a transmit-path control, and those move with the sweeps. It
 * graduates the moment that batch lands.
 *
 * `OperateQsoStrip.tsx` (batch 18, 2026-08-19) is here on the same narrow ruling, for FOUR
 * controls: STOP TX and TUNE — Operate's stop-line census, and Stop TX is the only control in
 * this cockpit that cuts an over in flight; ATU, which keys the rig's own tuning carrier
 * exactly as SetupHealth's Prove TX does; and the TX On/Off TOOLTIP, the wording that states
 * the abort semantics ("an FT over already in flight finishes"). Their labels and tooltips
 * stay written in the strip until the transmit-path batch moves them with the stop-line
 * sweeps re-run. Everything else in that file is migrated — the sequencer roles, the state
 * cap, the rig-divergence and narrow-filter chips, the now-sending readout, the free-text
 * form, the transmit-cycle and Skip Tx1 controls and the next-slot countdown — and the
 * mode-capability prose those controls SHARE ("this mode is receive-only", the beacon note)
 * moved with them: it describes the MODE, not the control it is hung on. Operate's third
 * census holder, Esc, is a window keydown with no string at all.
 *
 * `RttyCockpit.tsx`, `PskCockpit.tsx` and `SstvView.tsx` (batch 19, 2026-08-19) are here on
 * the same narrow ruling, and this batch is where it is stated in full: THE BATCH MOVES NO
 * CONTROL THAT STOPS A TRANSMISSION, whether or not a sweep looks for it. These three share
 * one stop-line shape, which is why they were migrated together — one reviewer, one mental
 * model. What stayed written, per file:
 *
 *   · RTTY — the dock's Esc/Stop macro (both spans and its tooltip; `stop-line.test.tsx`
 *     finds it by accessible name, /^esc\s*stop$/i), the auto-sequencer's Abort (census,
 *     conditionally rendered so no sweep sees it), the `stream` pane's "Auto on" toggle
 *     (its off-click is seq.abort() + Engine::rtty_stop() — a REAL stop, pane-resident,
 *     which is exactly why it is on no sweep's list), and the continuous-TX latch.
 *   · PSK — the same Esc/Stop macro and the same continuous-TX latch. No sequencer.
 *   · SSTV — the transmit dock's Stop (census; found by accessible name, /^stop$/i), the
 *     bar's own aria-label, which names the controls it holds, and the sentence Stop
 *     announces when it fires.
 *   · RTTY and PSK both — the TX-on-air pill's tooltip, which is the wording that states
 *     what Stop TX does to an over in flight (the batch-18 ruling on Operate's TX On/Off
 *     tooltip, verbatim).
 *   · JS8 (2026-09) — the TX-on-air pill's tooltip only (the batch-19 ruling, verbatim: the
 *     wording that states what Stop TX does to a frame in flight). Stop TX and Tune are
 *     drawn by CockpitHeader and deferred there.
 *
 * The TX-ENABLE LATCH is on all three cockpits' censuses and is drawn by `CockpitHeader`,
 * so it is deferred there rather than in any of these files. What DID move is everything
 * around them, senders included — the F-key macros, both compose bars and their Send, the
 * auto-sequencer's CQ/Answer, SSTV's Send and its whole composer — on the batch-18 ruling
 * that a control which STARTS a transmission is not what "transmit control" means here. So
 * did the refusal TOASTS those deferred controls raise: a toast is not a control and no
 * sweep can see one. All three graduate the moment the transmit-path batch lands.
 *
 * `PhoneCockpit.tsx` and `VoiceKeyer.tsx` (batch 21, 2026-08-19) are here on that same narrow
 * ruling — THE BATCH MOVES NO CONTROL THAT STOPS A TRANSMISSION, whether or not a sweep looks
 * for it — and Phone is the densest transmit surface in the tree, so what stayed written is
 * worth naming exactly:
 *
 *   · Phone — THE PTT ROW, whole. Five of the button's labels ARE the accessible name
 *     `stop-line.test.tsx` matches (/push to talk|on air — release to stop|on air — press again to stop|tx locked|tx off —
 *     click to enable/i); a sixth, "Armed — talk to transmit", shows while a streamed press waits
 *     for the voice, under the keyed name ("press again to stop" with Lock on); a seventh, "Over ended" ("release PTT",
 *     or "press PTT to unkey" with Lock on), shows after the station ended a driven press until PTT clears it, and no sweep
 *     matches it, as nothing is on the air then. Its three-armed tooltip is that control's description, naming
 *     which switch is down and the mic the operator talks on. The LOCK toggle beside it stays
 *     with them because it decides whether the window's Space keyup is a PTT release at all —
 *     the census's fourth holder — and the Field Day exchange chip stays because it shares the
 *     row. Stop TX and Tune, Phone's other two census holders, are drawn by `CockpitHeader`
 *     and are deferred there with the RTTY/SSTV latch.
 *   · The voice keyer — its ■ Stop, which really does end an over (stopVoice →
 *     Engine::stop_voice flushes the output ring and unkeys) and is pane-resident, so it is
 *     deliberately on no sweep's list; and the ■ Stop & save beside it, which ends the
 *     RECORDER rather than a transmission but shares that vocabulary, so the pair is reworded
 *     in one batch instead of drifting apart.
 *
 * What DID move includes everything those controls are surrounded by, the refusal TOASTS the
 * PTT handler raises included (the batch-19 ruling: a toast is not a control and no sweep can
 * see one), and the whole voice keyer besides its two buttons — a pane that STARTS a
 * transmission is not a transmit control (batch 18). Both files graduate the moment the
 * transmit-path batch lands. Deliberately NOT migrated and flagged in PhoneCockpit: the ⊞
 * menu note for the voice keyer (VOICE_KEYER_STOPS_ON_HIDE; its Undo twin went with the pane id), because
 * the other four notes on that same menu live in `features/panelHost.ts`, `waterfall.ts` and
 * `TxMeters.tsx`, which this batch does not own — moving two of five would leave one menu
 * speaking two languages. They are named constants, so the guard cannot see them either way.
 *
 * `CockpitHeader.tsx` and `TopBar.tsx` (batch 22, 2026-08-19) are here on that same ruling, and
 * they are WHERE THE STOP LINE ACTUALLY RENDERS — which is why that batch was ordered last:
 *
 *   · The cockpit header draws FOUR transmit controls for SIX cockpits at once (Phone, CW,
 *     RTTY, PSK, SSTV and Operate), so one wrong word there is a six-cockpit regression that
 *     the name backstop — exact-word on vocabulary ids — cannot see. STOP TX (the `halt_tx` on
 *     every one of those censuses), TUNE (Phone, CW and Operate), the TX-ENABLE LATCH (a stop
 *     control in RTTY and SSTV, and the reason its branch keys on the slot flag rather than the
 *     arbiter) and ATU, which keys the rig's own tuning carrier exactly as SetupHealth's Prove
 *     TX does. Three of the four are matched by accessible name in `stop-line.test.tsx`
 *     (/^stop tx$/i, /^tune$|^tuning…$/i, /^▼ tx on$|^■ tx off$/i). The TX/RX pill's three
 *     plates stay with them: the pill is the PASSIVE rendering of that same latch, and the two
 *     must never read as different controls.
 *   · The top bar keeps its TX CLUSTER: TX On/Off, whose two tooltip arms state the abort
 *     semantics ("an FT over already in flight finishes" — the batch-18 ruling), TUNE, STOP TX,
 *     and the TX WATCHDOG chip, which is what the watchdog says once it has halted an over (since
 *     2026-11-07 a status-lane item App raises in catalog words, no longer a chip of the bar).
 *
 * Everything around them moved — the wheel-tune tooltips and the band-edge toast, the power
 * slider (batch 13: a configuration control on the transmit path is not a transmit control),
 * the CAT pill, the tier pills, the operator/Help/Field chips, the RX meter, the clock and
 * sync readouts, Hold Tx and the whole transmit-cycle group — and so did the mode-capability
 * prose the deferred controls SHARE ("this mode is receive-only"), which describes the MODE
 * and not the control it is hung on. Both files graduate the moment the transmit-path batch
 * lands.
 *
 * ⚠️ THIS LIST IS A CONCESSION, NOT A HOME. A file belongs here only while a migration is
 * partial; when the last section moves it graduates to MIGRATED, and nothing else may be
 * added to it to dodge a failing check.
 */
const PARTIAL = [
  // The Settings panel: SettingsPanel.tsx and each of its section files not on MIGRATED.
  ...PANEL_FILES.filter((f) => !MIGRATED.includes(f)),
  // connHealth.ts (2026-12-13) — the words beside a Connections row's dot, shared by Settings and
  // the setup wizard. "keyring not unlocked" is catalogued; the older state words are still
  // written in English here and move with the rest of the Connections panel.
  'settings/connHealth.ts',
  // CockpitTxStrip.tsx (2026-10-02) — FT's TX cluster on every operating
  // screen, the controls `CockpitHeader.tsx` was on this list for, moved and not created: the
  // TX-ENABLE LATCH and its read-only twin, TUNE, ATU and STOP TX keep their written labels and
  // tooltips until the transmit-path batch, with the stop-line sweeps re-run. Everything else it
  // draws (the group's name, the TX state, Hold Tx, a remote stop's progress) is catalogued.
  'components/CockpitTxStrip.tsx',
  // StopTxButton.tsx (2026-12-29) — the shell row's Stop TX, moved out of ShellBars.tsx unchanged so Satellites' row
  // and its window draw the same one. Its label and tooltip move with the transmit-path batch.
  'components/StopTxButton.tsx',
  'shell/ShellBars.tsx',
  'components/UtcClock.tsx',
  'components/SetupHealth.tsx',
  'components/AprsCockpit.tsx',
  'components/OperateQsoStrip.tsx',
  // FtAtuButton.tsx (2026-12-16) — the strip's ATU button and its faces, moved out of OperateQsoStrip.tsx unchanged so
  // FT's radio line can draw it on the Guided board without importing the strip. Here for the strip's one deferral: ATU
  // keys the rig's tuning carrier, and its label and tooltips move with the transmit-path batch.
  'components/FtAtuButton.tsx',
  'components/RttyCockpit.tsx',
  'components/PskCockpit.tsx',
  'components/Js8Cockpit.tsx',
  'components/SstvView.tsx',
  // SstvViewer.tsx (2026-09-15) — the received-picture pop-out, extracted from SstvView's
  // gallery when a thumbnail became clickable, so it arrives already fully catalogued.
  // Without it here every `sstv.viewer.*` entry reads as an orphan, exactly as
  // SplitControl's did: the strings are new, and the scanner only looks where it is told.
  // It carries no control that stops a transmission — it is a receive-side window and
  // renders nothing that keys a radio.
  'components/SstvViewer.tsx',
  'components/PhoneCockpit.tsx',
  // SplitControl.tsx (2026-08-26) — extracted FROM PhoneCockpit when CW and Operate gained a
  // real split control, so it arrives already fully catalogued. Without it here every
  // `phone.split.*` entry reads as an orphan, because the strings moved and the scanner did not.
  'components/SplitControl.tsx',
  'components/VoiceKeyer.tsx',
  // The quit's logbook dialog (2026-09-23, SPEC-1's C10) — born catalogued. Its Stop TX, shown
  // only over a radio that is still running, is `quit.logbook.stopTx`: the control's name as the
  // cockpits write it, held in the catalog because this dialog is otherwise all prose.
  'components/LogbookSaving.tsx',
  // waterfall.ts (2026-09-26) — for MASTER_PALETTES' `labelKey` alone: Cividis's menu entry says
  // "colour-blind safe" in the catalog's words, which the orphan check can only see if it reads
  // this file. The rest of its palette labels are still code, the English "Auto (theme)" among
  // them, so it is partial in exactly this list's sense and does not belong on MIGRATED.
  'waterfall.ts',
  // api.ts (2026-10-29) — for `callStation` alone: it puts the engine's English refusal of a
  // click on a call shown as <...> in the operator's language (`shell.work.unresolved*`), which
  // the orphan check can only see if it reads this file. Its other errors are still code.
  'api.ts',
]

/** Attributes whose value a human reads — on hover, or through a screen reader. */
const VISIBLE_ATTRS = new Set([
  'title',
  'placeholder',
  'alt',
  'label',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
])

/** Calls whose first argument becomes visible prose. */
const PROSE_CALLS = new Set(['pushToast', 'pushLockToast', 'withErrorToast', 'confirm', 'alert', 'confirmDialog'])

interface Finding {
  file: string
  line: number
  kind: string
  text: string
}

/** Two or more letters in a row — the difference between prose and `✕`, `×`, `—`, `{' '}`. */
const isProse = (s: string) => /\p{L}{2,}/u.test(s)

/** The literal text an expression contributes, or null when it is computed at runtime. */
function literalText(sf: ts.SourceFile, n: ts.Node | undefined): string | null {
  if (!n) return null
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text
  if (ts.isTemplateExpression(n)) {
    return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ')
  }
  if (ts.isJsxExpression(n)) return literalText(sf, n.expression)
  if (ts.isParenthesizedExpression(n)) return literalText(sf, n.expression)
  if (ts.isConditionalExpression(n)) {
    // `title={ok ? 'Receiving audio' : 'No RX audio'}` — both arms are prose.
    const parts = [literalText(sf, n.whenTrue), literalText(sf, n.whenFalse)].filter(Boolean)
    return parts.length ? parts.join(' ') : null
  }
  return null
}

/** Every user-visible string literal in one source file. */
export function findHardcoded(file: string, src: string): Finding[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX)
  const out: Finding[] = []
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const add = (n: ts.Node, kind: string, text: string) =>
    out.push({ file, line: line(n), kind, text: text.trim().replace(/\s+/g, ' ').slice(0, 60) })

  const visit = (n: ts.Node): void => {
    if (ts.isJsxText(n)) {
      if (isProse(n.text)) add(n, 'jsx-text', n.text)
    } else if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(sf)
      if (VISIBLE_ATTRS.has(name)) {
        const text = literalText(sf, n.initializer)
        if (text && isProse(text)) add(n, `attr:${name}`, text)
      }
    } else if (
      ts.isJsxExpression(n) &&
      n.parent &&
      (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))
    ) {
      // A literal used as a JSX child: `{'Save'}`, `{`Work ${call}`}`.
      const text = literalText(sf, n.expression)
      if (text && isProse(text)) add(n, 'jsx-child', text)
    } else if (ts.isCallExpression(n)) {
      const callee = ts.isPropertyAccessExpression(n.expression)
        ? n.expression.name.text
        : ts.isIdentifier(n.expression)
          ? n.expression.text
          : ''
      if (PROSE_CALLS.has(callee)) {
        const text = literalText(sf, n.arguments[0])
        if (text && isProse(text)) add(n, `call:${callee}`, text)
      }
    }
    n.forEachChild(visit)
  }
  visit(sf)
  return out
}

/** Every catalog key a file names — `t('…')` and `<T k="…">`. */
export function findKeys(file: string, src: string): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX)
  const out: string[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't') {
      const a = n.arguments[0]
      if (a && ts.isStringLiteral(a)) out.push(a.text)
    } else if (ts.isJsxAttribute(n) && n.name.getText(sf) === 'k') {
      const v = n.initializer
      if (v && ts.isStringLiteral(v)) out.push(v.text)
    } else if (ts.isPropertyAssignment(n)) {
      // Key tables: `{ labelKey: 'settings.station.callsign.label' }`.
      const name = n.name.getText(sf)
      if (/Key$/.test(name) && ts.isStringLiteral(n.initializer)) out.push(n.initializer.text)
      if (name === 'prose' && ts.isStringLiteral(n.initializer)) out.push(n.initializer.text)
    }
    n.forEachChild(visit)
  }
  visit(sf)
  return out
}

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8')

// ── the guard fires (positive control) ────────────────────────────────────────────────

const VIOLATIONS = `
import { pushToast } from '../toast'
export function Bad({ ok, call }: { ok: boolean; call: string }) {
  return (
    <div title="Stop transmitting" aria-label="Dismiss alert">
      Hardcoded prose here
      {'Also hardcoded'}
      <input placeholder={\`QSY to \${call}\`} />
      <button title={ok ? 'Receiving audio' : 'No RX audio'} onClick={() => pushToast('Could not save')} />
      <span aria-hidden>✕</span>
      {' '}
    </div>
  )
}
`

const CLEAN = `
import { t } from '../i18n'
import { T } from '../i18n/T'
export function Good({ call }: { call: string }) {
  return (
    <div title={t('common.dismiss')} aria-label={t('settings.search.label')}>
      <T k="reveal.prompt" tags={{ b: <strong /> }} vals={{ achievement: call, feature: call }} />
      <input placeholder={t('settings.search.placeholder')} type="search" role="combobox" />
      <span aria-hidden>✕</span>{' '}
      <em>{t('reveal.enable')}</em>
    </div>
  )
}
`

describe('the detector fires', () => {
  const found = findHardcoded('fixture.tsx', VIOLATIONS)
  const kinds = found.map((f) => f.kind).sort()

  it('catches every kind of hardcoded operator-visible string', () => {
    expect(kinds).toEqual([
      'attr:aria-label',
      'attr:placeholder',
      'attr:title',
      'attr:title',
      'call:pushToast',
      'jsx-child',
      'jsx-text',
    ])
  })

  it('reports where, so the failure is actionable', () => {
    const text = found.find((f) => f.kind === 'jsx-text')
    expect(text?.text).toBe('Hardcoded prose here')
    expect(text?.line).toBeGreaterThan(0)
  })

  it('does NOT fire on glyphs, spacers or non-visible attributes — the other direction', () => {
    expect(findHardcoded('fixture.tsx', CLEAN)).toEqual([])
  })
})

// ── the migrated surfaces are clean (the guard proper) ────────────────────────────────

describe('migrated surfaces carry no hardcoded operator-visible strings', () => {
  it('has a non-empty scope — a guard over nothing proves nothing', () => {
    expect(MIGRATED.length).toBeGreaterThan(0)
    for (const rel of [...MIGRATED, ...PARTIAL])
      expect(read(rel).length, `${rel} is readable`).toBeGreaterThan(0)
  })

  it('never checks a PARTIAL file for hardcoded strings — that is the whole concession', () => {
    for (const rel of PARTIAL) expect(MIGRATED).not.toContain(rel)
  })

  for (const rel of MIGRATED) {
    it(`${rel}`, () => {
      const found = findHardcoded(rel, read(rel))
      expect(
        found.map((f) => `${f.file}:${f.line} ${f.kind} "${f.text}"`),
        'this file is on the migrated list — move the string into ui/src/i18n/en.ts and ' +
          'call t() / <T>, or, if it is a technical token (callsign, grid, frequency, mode, ' +
          'ADIF field), name it as a constant and say so',
      ).toEqual([])
    })
  }
})

// ── keys and catalog agree ────────────────────────────────────────────────────────────

describe('every key resolves, and every entry is used', () => {
  // What the Settings bar calls a change is a table by setting, read as the values it holds.
  const savingNames = [...Object.values(APPLY_GROUPS).flatMap((g) => [g.title, ...Object.values(g.keys)]), ...Object.values(SAFETY)]
  // So is the table of what the old Settings' pages and sections were called.
  const oldNames = OLD_PAGES.flatMap((p) => [p.name, ...Object.values(p.sections)])
  const used = new Set([
    ...[...MIGRATED, ...PARTIAL].flatMap((rel) => findKeys(rel, read(rel))),
    ...[...savingNames, ...oldNames].filter((k) => typeof k === 'string'),
  ])

  it('finds keys at all — the extractor is not silently returning nothing', () => {
    expect(used.size).toBeGreaterThan(10)
  })

  it('names no key the English catalog lacks', () => {
    const missing = [...used].filter((k) => !(k in EN))
    expect(missing, 'a t()/<T> key with no catalog entry renders the key itself').toEqual([])
  })

  it('leaves no orphan entry behind', () => {
    const orphans = (Object.keys(EN) as MessageKey[]).filter((k) => !used.has(k))
    expect(
      orphans,
      'catalog entries nothing references — every one of these would be handed to a ' +
        'translator to translate for nobody',
    ).toEqual([])
  })
})
