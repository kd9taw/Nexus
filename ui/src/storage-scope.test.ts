// Which browser-storage keys are PRIVATE to a window and which are shared by the whole
// station — the classification itself, and a scan proving the call sites agree with it.
//
// Two failure modes, and they are not symmetric:
//   - a shared key scoped by mistake → silent cross-talk stops; the operator sets a
//     preference and it mysteriously does not stick. Worst case: an "already fired"
//     dedupe set re-alerts the SAME event once per open window.
//   - a per-surface key left shared → two windows overwrite each other's layout.
// The scan below catches both, and catches the nastier variant of the second: a key
// written from more than one component where only one site got migrated.
//
// Reads the tree the same way wire-consistency.test.ts reads dto.rs. Deliberately NOT a
// jsdom test — nothing here needs a DOM; the behavioural half lives in
// features/windowScope.test.ts.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative } from 'node:path'
import { scopedKey, surfaceKey } from './features/windowScope'
import { panelStorageKey } from './features/panelState'
import { PALETTE_ROLES } from './features/paletteRoles'
import { SCALE_KEYS } from './spectrum/scaleSettings'

/** Every base key routed through the per-surface scope. Adding one here without routing
 *  it (or routing one without adding it here) fails `routes exactly the per-surface keys`
 *  below — the list and the code cannot drift apart. */
export const PER_SURFACE = [
  'neededFilters',
  // The RF panadapter's chosen span (Band, Full, ±kHz) in the CW and Phone cockpits
  // (spectrum/rfSpan.ts): per window, like the audio scope's span chips, so a torn-off cockpit keeps
  // its own. The main window's spelling is the bare key an earlier build kept for the whole station.
  'nexus.cw.rfSpan',
  'nexus.phone.rfSpan',
  // The scope view chip (RF / Audio / Both in CW, RF / Audio in Phone; spectrum/rfSpan.ts): what THIS
  // window's scope draws, per window like the span chips beside it.
  'nexus.cw.scopeView',
  'nexus.phone.scopeView',
  'nexus-ui-scale-mode',
  // The Simple layout's own UI scale choice (features/layout `layoutKey`; useScale): per window like Full's,
  // and never Full's key, so a switch of layout writes nothing of the other's.
  'nexus-ui-scale-mode-simple',
  // APRS's body (layout L7): the station list column's width and the side the map stands on —
  // statements about THIS window's shape, like Connect's rail widths and Operate's rail side.
  // The APRS map's own choices: its map, view and filters (features/aprsMap), and its Layers
  // panel (MapView) — per window, like Connect's map and Layers panel.
  'nexus.aprs.map',
  'nexus.aprs.map.layers',
  'nexus.aprs.mapSide',
  'nexus.aprs.railWidth',
  // The record of boards before the library (features/boards/boardStore): one per window, read where there is
  // no library yet and never written.
  'nexus.boards',
  // Which board each place of THIS window shows (features/boards/boardStore): a pop-out opens on the main
  // window's choices and keeps its own from its first change. The library of boards itself is one for the
  // station's windows, and durable (features/durableStore `nexus.boards.library`).
  'nexus.boards.place',
  // The same, for the Simple layout (features/layout): each layout remembers its own boards.
  'nexus.boards.place-simple',
  // Conditions' board record (features/conditions/conditionsBoardState): the board THIS window shows, the
  // operator's changes beside each factory board and the personal board migrated from its old layout.
  'nexus.conditions.boards',
  // Which tab each tabbed cell of a board shows (features/boards/boardTabs): UI state of THIS window, never
  // the board's, like the Awards view's tab below.
  'nexus.boards.tabs',
  // Whether a screen's layout is locked (components/boardEditSession): THIS window's tick that the panels of a
  // board of the operator's own take no move and no edge drag outside edit mode. A preference of the window's.
  'nexus.boards.layoutLocked',
  // FT's radio line: the last other mode used, pinned as a fourth pill (features/widgets/ft/RadioLine) — what
  // THIS window was last switched to, like its tabs.
  'nexus.ft.lastOtherTier',
  // FT's board head's height per width class (components/ftScreen): the divider under THIS window's head. Each
  // digital screen in its board frame keeps its own, the same kind.
  'nexus.ft.headFill',
  'nexus.rtty.headFill',
  'nexus.psk.headFill',
  'nexus.jtty.headFill',
  'nexus.sstv.headFill',
  'nexus.tempo.headFill',
  'nexus.js8.headFill',
  // …and Phone's and CW's (components/PhoneCockpit, CwCockpit through ftScreen `useHeadFill`), the same kind.
  'nexus.phone.headFill',
  'nexus.cw.headFill',
  // Phone's and CW's board arrangement (components/radioScreen `useRadioArrangement`): Auto, Console or Strip, what
  // THIS window's screen was last set to, like FT's layout.
  'nexus.phone.arrangement',
  'nexus.cw.arrangement',
  // …and the readouts THIS window's ⊞ Panels has hidden on them (`useRadioReadouts`).
  'nexus.phone.readouts',
  'nexus.cw.readouts',
  // Whether Phone's voice keyer is folded in THIS window's dock (features/keyerFold): the dock's own key, where the
  // keyer's open state was once its pane's entry in this window's panel record.
  'nexus.phone.dock.keyerFold',
  // Whether Phone's and CW's whole log form stands open over THIS window's dock (components/radioScreen
  // `useLogFormOpen`): the same kind as the keyer's fold.
  'nexus.phone.dock.logForm',
  'nexus.cw.dock.logForm',
  // Whether the operator closed the FreeDV pane while FreeDV was the mode, in THIS window (features/freedvNative).
  'nexus.phone.freedvClosed',
  'nexus.awardsTab',
  // The Awards and Satellites views' column split (layout L7): a proportion of THIS window's grid.
  'nexus.awards.columns',
  // Whether THIS window's Connect draws the dashboard bar over its header (a layout writes it: Frame +
  // bar on, every other layout and Reset layout off). A pop-out inherits the main window's until it
  // picks a layout of its own, like the placement it is read back with.
  'nexus.connect.bar',
  // Whether THIS window's stored layout has had the Best times box put in once (connectConfig's
  // migrateBestTimes): the dashboard window keeps a layout of its own, and gets the box in it too.
  'nexus.connect.bestTimes.v1',
  'nexus.connect.config',
  // The Best times box's last call and mode (features/bestTimesAsk, BestTimesPane): what THIS window's
  // box was last asked, a convenience, like a box's sort.
  'nexus.bestTimes.call',
  'nexus.bestTimes.mode',
  // The Getting Out box's Start fresh time (features/getoutSince): an antenna test in THIS window. A
  // pop-out starts on the main window's and diverges at its first press; a restart keeps it.
  'nexus.connect.getout.since',
  // The Getting Out list's sort, one record of every box's choice keyed by the box's place
  // (features/getoutSort): what THIS window's boxes show, like the POTA/SOTA box's sort below.
  'nexus.connect.getout.sort',
  'nexus.connect.globe3d.layers',
  'nexus.connect.insights.collapsed',
  'nexus.connect.intent',
  // Each Connect intent's remembered map (projection, layers, colour mode, 2-D/3-D) —
  // features/intentMapSettings. Per-surface for the reasons projection and layers were; the
  // old shared projection/layers/map3d keys stay listed because it still READS them to migrate.
  'nexus.connect.intents',
  'nexus.connect.layers',
  // The Layers panel folded to its pill (MapLayersPanel) — per window, like the Conditions rail,
  // and one record for the 2-D and 3-D panels, which sit in the same place.
  'nexus.connect.layersPanel.collapsed',
  // Connect's POTA/SOTA box keeps its OWN copy of the board's filters (PotaSotaView OTA_KEYS.box),
  // per window like the view's `nexus.ota.*` below: a chip in the box never moves the view's.
  'nexus.connect.ota.bandFilter',
  'nexus.connect.ota.continentFilter',
  'nexus.connect.ota.countryFilter',
  'nexus.connect.ota.hideWorked',
  'nexus.connect.ota.modeFilter',
  'nexus.connect.ota.onlyNew',
  'nexus.connect.ota.program',
  'nexus.connect.ota.sortAsc',
  'nexus.connect.ota.sortKey',
  // …and its Needed box (connect/NeededBox) keeps its own copy of the Needed board's filters, for the same
  // reason: a chip in the box never moves the Needed view's `neededFilters`, nor a cockpit pane's.
  'nexus.connect.neededFilters',
  'nexus.connect.map3d',
  // The map's full-screen chrome-hide. Per-surface for the same reason map3d is — it is a
  // statement about ONE window — and the one per-surface key here that is deliberately read
  // WITHOUT `surfaceGet`'s inheritance (MapView's `loadFull`): a window shape carried into a
  // brand-new pop-out opens it with chrome the operator never hid.
  'nexus.connect.mapfull',
  'nexus.connect.projection',
  // The two rail widths the operator dragged (2026-09-13). A width is a statement about one
  // window's shape: a pop-out inherits it on first open and clamps it against its own box.
  'nexus.connect.railWidths',
  // The large log line's text size (its A− / A+), in the contest logger window and at the top of the
  // main window's Contest screen: how large THIS window's entry and last contacts read, for the person
  // at its monitor. Each window writes its own; a logger window never sized starts from the main's.
  'nexus.contestLogger.textScale',
  // The CW audio scope's span chips (Filter / Std / Full): a statement about THIS window's scope,
  // like the waterfall's span (a torn-off copy may run wide beside a narrow docked one).
  'nexus.cw.scope.span',
  // The dashboard rail beside the cockpits (features/dashRail): which box is in each slot, whether it
  // shows beside each section, and its width — statements about THIS window, like Connect's.
  'nexus.dashrail.config',
  'nexus.dashrail.sections',
  'nexus.dashrail.width',
  // The side stage the rail stands on (features/dashRail, features/conditions/conditionsBoardState): the full
  // stage's width, the board it shows, and its own Conditions record — statements about THIS window.
  'nexus.stage.board',
  'nexus.stage.conditions',
  'nexus.stage.width',
  'nexus.decodes.filter',
  // The Phone cockpit's Needed pane's own filter record (#345). The board's `neededFilters`
  // under another name, for the same reason: what THIS board shows. Never that key — a chip in
  // the pane and one on the Needed view must not move each other.
  'nexus.phone.neededFilters',
  // …and the CW cockpit's (CW gains Phone's two feeds), for the same reason and apart
  // from both of the above.
  'nexus.cw.neededFilters',
  'nexus.decodes.hideB4',
  'nexus.decodes.hideB4Scope',
  'nexus.decodes.hideBlocked',
  'nexus.decodes.hideConfirmed',
  // Band Activity's newest-on-top order (#276) — the same class as the chips above it: a
  // statement about what THIS pane shows, so a torn-off Operate window may read the other way.
  'nexus.decodes.newestTop',
  // JTTY's two display options (WSJT-X's Lower case and Include Time), the same class: a
  // statement about what THIS window's panes show.
  'nexus.jtty.includeTime',
  'nexus.jtty.lowerCase',
  'nexus.logbook.globespin',
  // The width the operator dragged the log prompt to (#551, LogConfirm): a size in THIS window, fitted
  // into it when the prompt opens, like the rail widths.
  'nexus.logPrompt.width',
  // Where the operator dragged the log prompt to (#661), the same class: a place in THIS window, fitted into it.
  'nexus.logPrompt.place',
  // The 2-D maps' style, Atlas or Dark (features/mapStyle): how THIS window's flat map and 2-D globe
  // look, one record for Connect's map and the APRS map, like the Layers panel's fold.
  'nexus.map.style',
  'nexus.operate.layout',
  // Which side Operate's rail stands on (layout L5): a layout choice of THIS window, like the
  // Classic / Roster pick on either side of it.
  'nexus.operate.railSide',
  // The callsign tags on Operate's waterfall: what THIS window's waterfall draws.
  'nexus.operate.waterfallCalls',
  // …and on a waterfall placed compact (a Simple board's), its own answer: off until the operator turns them on.
  'nexus.operate.waterfallCalls-compact',
  'nexus.operateLayout',
  'nexus.ota.bandFilter',
  // The continent and country filters: what THIS board shows, like the band and mode beside them.
  'nexus.ota.continentFilter',
  'nexus.ota.countryFilter',
  // Hide worked today: a statement about what THIS board shows, like the filters beside it — a
  // POTA board and a SOTA board in two windows may answer it differently.
  'nexus.ota.hideWorked',
  'nexus.ota.modeFilter',
  // Only new: what THIS board shows, like Hide worked today beside it.
  'nexus.ota.onlyNew',
  'nexus.ota.program',
  'nexus.ota.sortAsc',
  'nexus.ota.sortKey',
  // Stay on this board: what HUNT does on THIS board.
  'nexus.ota.stay',
  // The Phone audio scope's span chips, for the same reason as CW's.
  'nexus.phone.scope.span',
  'nexus.phonescope.dss',
  'nexus.phonescope.flow',
  // The rig scope's slow-scope look (smooth scroll or a row per sweep): like 3D and flow, a look of
  // THIS window's scope, so a torn-off cockpit can show the other one beside it.
  'nexus.phonescope.rows',
  'nexus.phonescope.win',
  'nexus.roster.filters',
  // The RTTY waterfall's speed: a look of THIS window's waterfall, like its span, flow and 3D.
  'nexus.rtty.waterfall.speed',
  'nexus.sats.columns',
  'nexus.sats.favOnly',
  'nexus.spotlegend',
  // The Spots view's hidden modes and picked bands (useRememberedList): what THIS window's board shows,
  // kept across restarts, so the Pop out has its own. A cockpit's pane of the board (one that names its
  // modes) remembers its own bands and allowed modes the same way, as `<key>.<scope>`
  // (`nexus.spots.bands.phone`, `nexus.spots.shownModes.cw`), each pane its own copy (#686); it never reads
  // or writes the view's. Connect's box keeps its copy in the session (SESSION_SCOPED below).
  'nexus.spots.bands',
  'nexus.spots.hiddenModes',
  'nexus.spots.shownModes',
  // How far back Hide worked reaches (`useRememberedChoice`): kept the same way, by the view, its Pop out and every
  // pane, Connect's box included (#752).
  'nexus.spots.workedWindow',
  // Connect's bottom strip height (layout L7): a % of THIS window's grid, like the strips below.
  'nexus.split.connect.strip',
  // The Contest screen's log height and the last contacts' over it: a % of THIS window's screen, like
  // the strips around them (the main window's Contest screen, its pop-out and the logger window differ).
  'nexus.split.contest.log',
  'nexus.split.contest.recent',
  'nexus.split.cw.scope',
  // JS8's waterfall height (layout L2): a % of THIS window's shell, like the three beside it.
  'nexus.split.js8.waterfall',
  // The Logbook's globe band height (layout L7): a % of THIS window's list, the same kind.
  'nexus.split.logbook.globe',
  'nexus.split.operate.waterfall',
  // Operate Classic's Tx1–Tx6 machine height (layout L5), the same kind.
  'nexus.split.operate.tx',
  'nexus.split.phone.scope',
  // RTTY's and PSK's waterfall heights (layout L6), the same kind; and SSTV's picture stage.
  // JTTY's waterfall rides PSK's strip rule, under a key of its own.
  'nexus.split.jtty.waterfall',
  'nexus.split.psk.waterfall',
  'nexus.split.rtty.waterfall',
  'nexus.split.sstv.stage',
  // Tempo's three-pane waterfall height (2026-10-26): read once, to carry it into Tempo's head height (TempoFrame
  // `migrateTempoWaterfall`), a % of THIS window's workspace, the same kind.
  'nexus.split.tempo.waterfall',
  // …and whether THIS window was offered it (TempoFrame `tempoWaterfallMigration`'s once-per-window marker).
  'nexus.tempo.headFillFromThreePane',
  // The log mode a satellite left THIS window's radio on, for the next start (App, `RadioStatus.heldLogMode`).
  'nexus.satLogMode',
  // The section each area was last on (shell/shellPrefs): where THIS window left each area, as
  // `nexus.view` is where it left off.
  'nexus.shell.last',
  'nexus.view',
  'nexus.waterfall.dss',
  'nexus.waterfall.flow',
  // The waterfall's span, one key per mode (Waterfall's `zoomKey`): a pick in one mode never moves
  // another's. The old shared key is still read, so a span chosen before keeps opening as it did.
  'nexus.waterfall.zoom',
  'nexus.waterfall.ft.zoom',
  'nexus.waterfall.tempo.zoom',
  'nexus.waterfall.rtty.zoom',
  'nexus.waterfall.psk.zoom',
  'nexus.waterfall.sstv.zoom',
  'nexus.waterfall.js8.zoom',
  'nexus.waterfall.jtty.zoom',
  'tempo-left-rail-w',
  // Which Tempo rail the operator set last (usePaneWidths; the rails went with Tempo's three-pane screen, and
  // Settings' Reset pane sizes still clears it). A statement about THIS window's two widths, like them.
  'tempo-rail-last',
  'tempo-right-rail-w',
]

/** Keys that describe the STATION or the PERSON and must never be scoped. Listed rather
 *  than inferred so a failure names the key that leaked. */
const SHARED = [
  // The own calls unticked in the POTA activator's combined block (AwardsMore): whose activations
  // are the operator's (a club call's are the club's) is a statement about the person, not a window.
  'nexus.awards.pota.leaveOut',
  // The Mail account callsign: the operator's, in every window, and a key the station keeps.
  'nexus.mail.callsign',
  // SSTV's "My picture already shows my callsign", remembered per picture by the hash of its bytes
  // (features/sstvIdInImage): a fact about a picture, so the same in every window.
  'nexus.sstv.idInImage',
  // Spot me's last comment for each mode on the Spots board (SpotsSpotMe): what the operator says about
  // themselves on a mode, the same whichever window's board they spot from.
  'nexus.spotMe.comments',
  // The Spots view's filters on their way to the window its Pop out opens (SpotsPanel's hand-off): written by
  // the main window, taken and deleted by that window. Per window, it would never reach the window it is for.
  'nexus.spotsPopOut.filters',
  // The contest logger window's layout (features/contestLoggerLayout): written by the main window to
  // say which layout it opens that window in, read by that window. One window, so one key.
  'nexus.contestLogger.layout',
  // The space-weather cards closed on the map (features/wxCardsClosed): closed on one map is closed on every map and
  // pop-out, until there is something new.
  'nexus.map.wxClosed',
  // Display units: one preference the whole station shares, like the country exclude.
  'nexus.units',
  // The date format (features/dateFormat): mirrored from settings exactly as units are, one
  // preference every window shares.
  'nexus.dateFormat',
  // The scale digits' size (features/scaleDigits, #586): mirrored from settings as the date format is.
  'nexus.scaleDigitsPct',
  // Zero the lower digits when a digit is stepped (features/zeroLowerDigits, #647): mirrored the same way.
  'nexus.zeroLowerDigits',
  // "My bands" (features/myBands, #588): the station's hidden-bands list, mirrored from settings the same way.
  'nexus.hiddenBands',
  // …and the bands it added, mirrored beside it.
  'nexus.addedBands',
  // Logbook globe on/off (D#278): how this operator wants the Logbook to look, not a window
  // property — the same classification as units (features/logbookGlobe).
  'nexus.logbook.globe',
  // "Always show help" in Settings (settings/helpAlways): the same kind of standing preference.
  'nexus.settings.helpAlways',
  // The names of the Settings changes still waiting for Apply (settings/waitingNote), never a value: this window's own.
  'nexus.settings.waiting',
  // Station card on hover (features/callCardHover): the same kind of standing preference as the globe.
  'nexus.callCard.hover',
  // "Wipe an unlogged call when I QSY" (features/qsyWipe): the same kind of standing preference.
  'nexus.logLine.qsyWipe',
  // "Level advice while operating" (features/rxLevelLine): the same kind of standing preference.
  'nexus.audio.levelLine',
  // Prose language: the same preference in every window, for the same reason units are. A
  // pop-out band map reading a different language than the window that spawned it would be
  // the shape of bug this list exists to prevent.
  'nexus.locale',
  // Wildcard call-hide: a standing display preference across windows (features/hideCalls).
  'nexus.decodes.hideCalls',
  // The row menu's narrower call hides (#346: one band, or for a while), beside the list above and
  // shared on the same ruling: hiding a call in one window's roster hides it in every window's.
  'nexus.decodes.hideCallsScoped',
  // Arbitrary-entity country excludes, stored beside the curated keys (F4MQS).
  'nexus.decodes.countryExclude.entities',
  // Whole continents hidden from band activity (#229), stored beside the entity picks and
  // SHARED on the same ruling as the country exclude below.
  'nexus.decodes.countryExclude.continents',
  // "CQ DX from my country" (#618, features/cqDxHome): Band Activity's display choice, SHARED on the
  // country exclusion's ruling — every window reads the band the same way.
  'nexus.decodes.cqDxHome',
  'nexus.navOrder', // left-rail section order — a person/station preference, same in every window
  'nexus-density',
  // The layout, Full or Simple (features/layout): one word per computer, followed by every window of it, and
  // whether the one-time small-screen offer was made. Simple's own Logbook columns are kept beside them
  // (features/simpleLogColumns): Full's are the station's, in settings.json.
  'nexus-layout',
  'nexus-layout-offered',
  'nexus.logbook.columns.simple',
  // Text size (#215): a fact about this screen and the eyes in front of it, like density. A
  // pop-out showing a different size from the window that spawned it would read as broken.
  'nexus-text-size',
  // The Logbook's "More columns" wide table (#239): a standing display preference, the same in
  // every window, like density.
  'nexus.logbook.moreColumns',
  // Field mode: being outdoors is a fact about the STATION, not a window — a pop-out beside
  // the main window in the same sunlight must follow it (DetachedPanel mirrors the hook).
  'nexus-field-mode',
  // High contrast (#215), the other input to `data-contrast`: a fact about the operator's
  // eyes and this screen, so every window of the station agrees, exactly like field mode.
  'nexus-high-contrast',
  // Night (Off / On / Auto at dusk): a fact about the room the station is in after dark, so a
  // pop-out beside the main window dims with it (DetachedPanel runs its own useNight).
  'nexus-night',
  // The optional local-time clock beside UTC (#253). Per MACHINE, like density and field mode:
  // local time is a fact about this computer's time zone, and every window of it agrees.
  'nexus-local-clock',
  // How the TX meters are drawn, Bars or Needle (#343, txMeterStyle.ts): a display preference about
  // this screen, so a popped-out cockpit draws its meters as the main window does.
  'nexus-txmeter-style',
  // Whether the band figures' opening and closing notices also pop up (features/osnFigures): how this
  // computer is told, so every window of it agrees.
  'nexus.osn.noticePopups',
  // The high-SWR cutoff, mirrored for the TX meters' tooltip (#476, swrCutoff.ts): a copy of a
  // station setting, so a popped-out cockpit's meters name the same number as the main window's.
  'nexus-swr-cutoff',
  // The colour roles (Settings ▸ Appearance ▸ Colours), one key per role: a preference about this
  // screen and the eyes in front of it, the same class as the theme, so every window agrees. The
  // role table is their one source (`classifies every colour-role key`, below).
  'nexus-palette-accent',
  'nexus-palette-amber',
  'nexus-palette-cyan',
  'nexus-palette-ok',
  'nexus-palette-readout',
  // The built-in theme (Settings ▸ Appearance ▸ Theme; useSkin.ts): part of the theme, the same
  // class, so a pop-out paints the theme the window that opened it paints.
  'nexus-skin',
  // The decode highlighting list (Settings ▸ Appearance ▸ Colours; features/signalHighlights.ts): a
  // preference about this screen and the eyes in front of it, like the colour roles, so every window agrees.
  'nexus-signal-highlights',
  'nexus-motion',
  'nexus-ui-scale-cap',
  // The answer to the one-time scaled-display prompt (useScale.ts): about the station's screen
  // and the eyes in front of it, like the cap; only the main window ever asks or reads it.
  'nexus-ui-scale-fit-rule',
  // Shrink to fit (useScale.ts `MAIN_AUTO_FLOOR`): whether Auto may take the main window below 100 %. About
  // the station's screen and the eyes in front of it, like the cap; only the main window reads it.
  'nexus-ui-scale-shrink',
  // The screen and scaling the below-floor hint was last said for (useBelowFloorHint.ts): about the
  // station's screen, so every window agrees it was said; only the main window says it.
  'nexus-below-floor-seen',
  'nexus.connect.chaseDefault.v1',
  // DXpeditions' "On the air too" on its time line (components/dxped/DxpedTimeline): how the operator reads the
  // calendar, not how a window is shaped, so the pop-out opens on the main window's choice and changes it for both.
  'nexus.dxped.withOnAir.v1',
  // The Calendar screen's List or Month and its short tests: how the operator reads it, so the pop-out opens the
  // same way.
  'nexus.calendar.view',
  // See full day's hand-off to the Conditions window (features/bestTimesAsk): written by one window for
  // ANOTHER to read, so it cannot be scoped to either.
  'nexus.bestTimes.handoff',
  'nexus.connect.mode',
  'nexus.cw.sensitivity',
  // The FT country-exclusion list. SHARED, and the one key here where that is a RULING
  // rather than a classification: a standing statement about how this operator chases is
  // not a property of a window. Per-surface, a torn-off band map would inherit it once and
  // then diverge on its first toggle, so the pop-out would show the decodes the main
  // window hides — two surfaces disagreeing about what is on the band.
  'nexus.decodes.countryExclude',
  'nexus.decodes.countryExclude.paused',
  // #680: hide a hidden country's stations even when they are new to you. Same ruling.
  'nexus.decodes.countryExclude.hideNeeded',
  // "Spots too": the Spots board follows the list. One switch for every window, like the list.
  'nexus.decodes.countryExclude.spots',
  'nexus.cw.tuneStep',
  'nexus.cwAssist',
  'nexus.dev.xray',
  // The Field Day contacts-per-hour goal. SHARED: a target rate is a statement about how this
  // operator is running the event, not about one window — a torn-off board showing a different
  // goal than the cockpit would be two surfaces disagreeing about the same target.
  'nexus.fd.rateGoal',
  // The unmerged-contacts offers the operator dismissed (ContestView). SHARED: the offer is about
  // this computer's contest journal, not one window, so a pop-out must not offer what the main
  // window put away. Not durable: dismissing deletes nothing, and a lost record only offers again.
  'nexus.contest.unmergedDismissed',
  'nexus.dxped.alarms',
  'nexus.dxped.chasing',
  'nexus.features.v1',
  'nexus.features.wizardSeen',
  // The welcome screen has been shown and closed (shell/welcomeRule): once per person, like the wizard's
  // mark. `movedSeen` and `lookSeen` (below) are the marks of the two dialogs it replaced, still written
  // with it and still read: an install that has `movedSeen` has seen this layout.
  'nexus.shell.welcomeSeen',
  'nexus.shell.movedSeen',
  // The Open Spotting Network step was answered (shell/osnRule.ts): once per install, apart from the
  // welcome's mark so it reaches those who closed the welcome before it existed.
  'nexus.shell.osnSeen',
  // The band figures page was answered (shell/osnRule.ts): once per install, apart from the step's mark.
  'nexus.shell.osnFiguresSeen',
  // How often Nexus was started, up to the start at which a new install is asked about beta versions (shell/betaRule).
  // SHARED: the radio windows of one computer are asked once between them. Not durable: the answer is.
  'nexus.shell.betasStarts',
  // The one-time zoom reset on the redesigned layout's first launch was decided (useZoomResetNotice):
  // once per install, the main window's to write. Not durable: a lost mark could only ask once more.
  'nexus.shell.zoomResetDone',
  // That reset was made and its welcome taken away by operating before it was answered: what changed and
  // what was stored, for the next launch to tell with Keep. SHARED, the main window's; not durable.
  'nexus.shell.zoomResetUntold',
  // The last crash the after-crash notice was answered about (useCrashReportNotice): SHARED, the main window's to
  // write. Not durable: a lost mark could only offer the report once more.
  'nexus.report.crashAnswered',
  // The "Make Nexus yours" card's mark, written with the welcome screen's (shell/welcomeRule).
  'nexus.shell.lookSeen',
  // ★-pinned JS8 calls. SHARED, and NOT durable: which calls this operator is holding at the
  // top of the roster is a fact about the operator rather than a window, but it is about who is
  // on the band right now — one click to remake, meaningless tomorrow — so it does not join the
  // watch list and the chase sets in DURABLE_KEYS (features/js8Pins).
  'nexus.js8.pins',
  // The JS8 lists' view choices (columns, orders, labels, heartbeats shown) and what was cleared,
  // removed or added (features/js8View). SHARED and not durable, for the pins' reason: how this
  // operator draws the lists is about the operator, not a window, and it is one click to remake.
  'nexus.js8.view',
  'nexus.js8.lists',
  'nexus.memory.bank.v1',
  'nexus.memory.bank.v2',
  'nexus.needed.autopop',
  // "Reopen my windows when Nexus starts" (features/windowReopen): a standing statement about how this operator wants
  // Nexus to start, read once by the main window, like the Needed board's own tick beside it. SHARED, not durable.
  'nexus.windows.reopen',
  // The Remote listener's volume (remote-web/audio-listen, 2026-10-03). SHARED: how loud this
  // browser plays the station is the listener's choice, not one window's, like the alert opt-ins.
  'nexus.remote.listenVolume',
  // The Remote operator's Mic level (remote-web/mic-level, 2026-10-03). SHARED for the same reason: how
  // loud this browser's microphone goes is a fact about the operator's microphone, not one window.
  'nexus.remote.micLevel',
  // Remote need alerts, opted in per browser. SHARED like autopop: whether this operator wants
  // to be told about new needs is not a fact about one window (remote-web/useNeedAlerts).
  'nexus.remote.needAlerts',
  // Remote rare-DX and new-POTA-activation alerts: the same per-browser opt-in, SHARED for the
  // same reason (remote-web/useRareDxAlerts, remote-web/usePotaAlerts).
  'nexus.remote.potaAlerts',
  'nexus.remote.rareDxAlerts',
  // The Remote page's relay test switch: 'force' makes every stream use the relay alone
  // (remote-web/stream-link, 2026-10-03). Set by hand in the console, for the whole browser: SHARED,
  // like the workspace flag below.
  'nexus.remote.relay',
  // The Remote page's flag that shows the old watch/control workspace again, hidden while streaming
  // is proven (remote-web/RemoteApp, 2026-10-02). Set by hand or by the compiled sweep, for the whole
  // browser: SHARED, like the alert opt-ins.
  'nexus.remote.workspace',
  'nexus.operate.tuneStep',
  'nexus.panels.wfDetached.v1',
  'nexus.phone.tuneStep',
  'nexus.profiles',
  'nexus.program.chirpHowtoSeen.v1',
  'nexus.program.recents.v1',
  'nexus.sats.alarms',
  'nexus.sats.chasing',
  'nexus.sats.chasingNorad',
  // The one-time seed marker. SHARED for the same reason the ★ set it seeded
  // is: per-surface, a second window would find "never seeded" and star ten
  // birds on top of whatever the operator had settled on.
  'nexus.sats.seeded',
  // Whether the operator has set or cleared a satellite star themselves (the shell gives Satellites its own
  // place in the bar for that). SHARED like the ★ set it speaks of: it is the station's, not a window's.
  'nexus.sats.starredByHand',
  // The transponder picked last on each bird and its ★ favorite (features/satTransponderPref).
  // SHARED and durable, like the ★ set: which one this operator works on a bird is the station's,
  // not a window's.
  'nexus.sats.transponders',
  // Which received picture the viewer pop-out is showing. SHARED on purpose and it is the
  // whole mechanism: the main window writes it and the viewer's `storage` listener follows,
  // so clicking a second thumbnail re-points the window that is already open instead of
  // opening another. Per-surface, the two documents would never see each other's writes.
  'nexus.sstv.viewer.path',
  // The contest screen window's "I saved the settings" (its contest switch). SHARED on purpose, and it
  // is the whole mechanism, as the viewer's path above is: the window writes it and the main window's
  // `storage` listener reads its settings again. Per-surface, the main window would never hear it.
  'nexus.contestScreen.saved',
  // The contest entry's call, for the band map window's right-click mark, and the "a marker changed"
  // stamp the band map window hears as a `storage` event (features/freqMarkers.ts). SHARED on purpose:
  // the entry and the band map are different windows, which is the whole reason for both keys.
  'nexus.contest.entryCall',
  // The station the maps follow (features/mapStation): the contact and the Logbook's row are known in the main
  // window, the map pop-outs hear them as a `storage` event. SHARED on purpose, the whole mechanism between them.
  'nexus.map.follow',
  // "Work this contest in CW / in Phone" from a contest window (features/contestWorkIn): the request the
  // main window hears as a `storage` event, the whole mechanism between the two; and the hint beside the
  // buttons, dismissed once for this computer whichever window showed it.
  'nexus.contest.workIn',
  'nexus.contest.workInHint',
  // A recall from the Memories pop-out asking the main window to open SSTV or APRS
  // (features/memoryRecall): heard as a `storage` event, the whole mechanism between the two.
  'nexus.memory.openScreen',
  // The Flex DAX note in the voice keyer (features/flexDaxNote), dismissed once for this computer like
  // the work-in hint above.
  'nexus.phone.flexDaxNote',
  // Phone's Tune note on a Yaesu with USB audio (features/yaesuTuneNote), dismissed once for this
  // computer like the Flex DAX note above.
  'nexus.phone.yaesuTuneNote',
  // The APRS map's one-time offer of the street map (components/AprsMapParts), put away for good on this computer
  // whichever window showed it, like the notes above.
  'nexus.aprs.streetOffer',
  'nexus.freqMarkers.changed',
  // "The Logbook's saved columns or filters changed" (features/logbookHost): the main window's Logbook and the
  // Logbook's own window each hear the other's save as a `storage` event. The whole mechanism between the two.
  'nexus.logbook.changed',
  'nexus.waterfall.detached',
  'nexus.waterfall.gain',
  'nexus.waterfall.palette',
  'nexus.waterfall.zero',
  // Each cockpit's scope scale record (spectrum/scaleSettings.ts: averaging, detector, G/Z, window).
  // Per cockpit, not per window, for the reason the waterfall's G/Z above are shared: a contrast
  // calibration against the station's noise floor that re-calibrating per window would surprise.
  'nexus.scope.phone',
  'nexus.scope.cw',
  'nexus.scope.operate',
  'nexus.scope.js8',
  'nexus.scope.rtty',
  'nexus.scope.psk',
  'nexus.scope.sstv',
  'nexus.scope.tempo',
  // The spectrum renderer's hidden backend setting (spectrum/choose.ts): WebGL2 or canvas-2D on THIS
  // machine, whatever the automatic choice says. A fact about the machine's graphics, not a window.
  'nexus.spectrum.backend',
  // The RF scope pane's, one record for the pane in all five digital cockpits (the same picture).
  'nexus.scope.rfpan',
  'nexus.watchlist',
  'nexus.workspace',
  'tempo-onboarded',
  'tempo-theme',
]

/** The subset of SHARED whose whole job is "this already happened". Per-surface here does
 *  not merely annoy — it re-fires the same alert once per open window, mid-pass. */
const DEDUPE = [
  'nexus-journey-seen',
  // The NOAA storm-watch serials already announced (arrivalAlert.ts): one toast per watch for the
  // whole station, not one per open window.
  'nexus.arrival.watchSeen',
  'nexus.dxped.alarms.fired',
  'nexus.sats.alarms.fired',
  // "The seed notice was read." Per-surface, the notice would reappear in
  // every pop-out and again after every window open — an announcement about a
  // one-time event, made repeatedly.
  'nexus.sats.seedAck',
  'nexus.update.dismissedVersion',
  'tempo-achievements-seen',
]

/**
 * Keys held in sessionStorage through `useSessionState` (useSessionState.ts: the Spots board's
 * filters, the Needed board's search). sessionStorage is
 * already per-webview by the platform, so these need no scope suffix — the same guarantee
 * PER_SURFACE buys, by a different mechanism (windowScope.test.ts leans on it for seenSet).
 * Their lifetime is deliberately shorter: these Spots filters are meant to survive a view
 * switch and die on app exit, unlike the roster/board filters and the Spots view's own modes and
 * bands, which persist across restarts (SpotsPanel's REMEMBERED_FILTERS says why each is which).
 *
 * Listed AND scanned for (see `classifies every useSessionState key`), because the raw-storage
 * scan below structurally cannot see them: the helper takes the key as a PARAMETER, so no
 * literal ever appears at a `sessionStorage.*` call site. This list used to name a stale trio
 * — `nexus.spots.modes` (renamed to hiddenModes), `.bands`, `.sort` — while the four keys
 * added after it went unlisted entirely, so it recorded a verdict on one key that no longer
 * existed and none on four that did.
 */
const SESSION_SCOPED = [
  'nexus.spots.filtersOpen',
  // The band a PANE of the board follows (#345: the Phone cockpit's Spots pane), kept only by that
  // pane and on again each run; the view keeps no follow switch at all. A pane keeps EVERY key here
  // as its own copy, `<key>.<scope>` (`nexus.spots.sort.phone`): same store, same lifetime, same
  // verdict. A cockpit's pane remembers its bands and the modes it allows instead (PER_SURFACE).
  // Connect's Spots box is a pane that names no modes and follows no band, so it keeps `bands` and
  // `hiddenModes` in its session copy (`nexus.spots.hiddenModes.connect`), the view's rule, and no
  // follow switch.
  'nexus.spots.followBand',
  // Hide worked. Session-lived like the filters around it: on again next launch, which is the default the
  // operator chose. How far back it reaches is remembered (PER_SURFACE).
  'nexus.spots.hideWorked',
  'nexus.spots.licensedOnly',
  'nexus.spots.localOnly',
  // Heard in my CQ zone / my ITU zone: beside Heard on my continent, kept the same way.
  'nexus.spots.cqZoneOnly',
  'nexus.spots.ituZoneOnly',
  'nexus.spots.query',
  'nexus.spots.sort',
  // Spotted-from filter (#174): the reporting voices' continents and countries.
  'nexus.spots.spotterConts',
  'nexus.spots.spotterEntities',
  'nexus.spots.states',
  // The Needed board's search box: the Spots board's, with the same session lifetime. A pane keeps
  // its own copy, `<key>.<filterKey>`.
  'nexus.needed.query',
  // My bands: whether a board is showing the rows on hidden bands (its note's press). A pane keeps its own copy.
  'nexus.needed.hiddenBandRows',
  'nexus.ota.hiddenBandRows',
  'nexus.spots.hiddenBandRows',
  // The same press for the rows in countries hidden in Band Activity ("Spots too").
  'nexus.spots.hiddenCountryRows',
]

describe('zero migration: the main window keeps the exact key strings already on disk', () => {
  // Asserted as LITERALS, key by key. A property test over the helper passes just as
  // happily against `${base}.main`, which is precisely what would orphan every saved
  // layout, zoom, projection and board filter the moment an operator upgrades.
  it.each(PER_SURFACE)('%s is byte-identical on the main surface', (base) => {
    expect(surfaceKey(base, 'main')).toBe(base)
  })

  it('spells out the keys most expensive to lose', () => {
    expect(surfaceKey('tempo-right-rail-w', 'main')).toBe('tempo-right-rail-w')
    expect(surfaceKey('tempo-left-rail-w', 'main')).toBe('tempo-left-rail-w')
    expect(surfaceKey('nexus-ui-scale-mode', 'main')).toBe('nexus-ui-scale-mode')
    expect(surfaceKey('nexus.connect.config', 'main')).toBe('nexus.connect.config')
    expect(surfaceKey('nexus.connect.projection', 'main')).toBe('nexus.connect.projection')
    expect(surfaceKey('neededFilters', 'main')).toBe('neededFilters')
    expect(surfaceKey('nexus.split.operate.waterfall', 'main')).toBe('nexus.split.operate.waterfall')
  })

  it('leaves the panel record on its own (already-shipped, already-suffixed) spelling', () => {
    // nexus.panels.* shipped in 0.15.0 ALREADY suffixed, so for that one key the
    // byte-identical string is the SUFFIXED one — the opposite of every other key. It
    // therefore builds its key itself, and this is what keeps the two rules apart.
    expect(panelStorageKey('operate', 'main')).toBe('nexus.panels.operate.main')
    expect(panelStorageKey('operate', 'w1')).toBe('nexus.panels.operate.w1')
    expect(surfaceKey('nexus.panels.operate', 'main')).toBe('nexus.panels.operate')
  })

  it('suffixes only above main, and never for the global scope', () => {
    expect(surfaceKey('nexus.view', 'w1')).toBe('nexus.view.w1')
    expect(surfaceKey('nexus.view', 'w2')).toBe('nexus.view.w2')
    expect(surfaceKey('nexus.view', 'r3')).toBe('nexus.view.r3')
    for (const inst of ['main', 'w2', 'r3']) {
      expect(scopedKey('tempo-theme', 'global', inst)).toBe('tempo-theme')
    }
  })

  it('keeps the radio scope bare until an r<id> surface exists', () => {
    // The tune-step and waterfall-calibration keys are shared TODAY and belong on 'radio'
    // once r<id> windows are openable (an IC-9700 on 2 m does not want the HF rig's step
    // size or noise-floor contrast). This is what makes that promotion a no-op on disk
    // instead of a rename that resets them.
    for (const base of ['nexus.phone.tuneStep', 'nexus.waterfall.gain']) {
      expect(scopedKey(base, 'radio', 'main')).toBe(base)
      expect(scopedKey(base, 'radio', 'w1')).toBe(base)
      expect(scopedKey(base, 'radio', 'r2')).toBe(`${base}.r2`)
    }
  })
})

// ── Call-site scan ──────────────────────────────────────────────────────────────────
const SRC = fileURLToPath(new URL('.', import.meta.url))

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'assets' || name === 'data') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) sources(full, out)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

/** Call sites that pass a key THROUGH (a function parameter or a JSX prop), so the literal
 *  lives at their callers. Declared explicitly, and each declaration is verified below. */
const INDIRECT: Record<string, string[]> = {
  'usePaneWidths.ts:key': ['tempo-right-rail-w', 'tempo-left-rail-w'],
  'components/ConnectView.tsx:key': ['nexus.connect.intent'],
  // Conditions' board record: the screen's own, or the side stage's (components/ConditionsScreen `stage`).
  'features/conditions/conditionsBoardState.ts:key': ['nexus.conditions.boards', 'nexus.stage.conditions'],
  // The Spots view's remembered modes and bands, and a cockpit pane's allowed modes and bands under its scope: the
  // hook that keeps them, and the Pop out's hand-off (SpotsPanel's REMEMBERED_FILTERS), which reads the view's
  // copy and writes the window's.
  'useRememberedList.ts:key': ['nexus.spots.hiddenModes', 'nexus.spots.bands', 'nexus.spots.shownModes', 'nexus.spots.workedWindow'],
  'components/SpotsPanel.tsx:key': ['nexus.spots.hiddenModes', 'nexus.spots.bands', 'nexus.spots.workedWindow'],
  // Reserved generic pane-grid persistence. Carries NO key today: no `PaneLayoutSpec`
  // literal exists in the tree (Connect composes the pure helpers and persists through its
  // own scoped `nexus.connect.config`). Routed through the scope helper anyway so the next
  // view to adopt `usePaneLayout` inherits per-surface behaviour instead of landing an
  // unscoped layout key — which no test could catch, since its literal would not be in the
  // classification either.
  'features/paneLayout.ts:spec': [],
  // The per-layout records (features/layout `layoutKey`): Full's key as it always was, and Simple's own.
  'features/boards/boardStore.ts:boardPlacesKey': ['nexus.boards.place', 'nexus.boards.place-simple'],
  'useScale.ts:layoutKey': ['nexus-ui-scale-mode', 'nexus-ui-scale-mode-simple'],
  // A board head's divider (components/ftScreen useHeadFill): each framed screen's own record.
  'components/ftScreen.tsx:key': ['nexus.ft.headFill', 'nexus.phone.headFill', 'nexus.cw.headFill', 'nexus.rtty.headFill', 'nexus.psk.headFill', 'nexus.jtty.headFill', 'nexus.sstv.headFill', 'nexus.tempo.headFill', 'nexus.js8.headFill'],
  // Phone's and CW's board arrangement, hidden readouts and open log form (radioScreen `useRadioArrangement`,
  // `useRadioReadouts`, `useLogFormOpen`),
  // one key of each per screen.
  'components/radioScreen.tsx:key': ['nexus.phone.arrangement', 'nexus.cw.arrangement', 'nexus.phone.readouts', 'nexus.cw.readouts', 'nexus.phone.dock.logForm', 'nexus.cw.dock.logForm'],
  'components/PaneSeam.tsx:storageKey': [
    'nexus.split.operate.waterfall',
    'nexus.split.cw.scope',
    'nexus.split.phone.scope',
    'nexus.split.js8.waterfall',
    'nexus.split.rtty.waterfall',
    'nexus.split.psk.waterfall',
    'nexus.split.jtty.waterfall',
    'nexus.split.sstv.stage',
    'nexus.split.operate.tx',
    'nexus.split.connect.strip',
    'nexus.split.logbook.globe',
    'nexus.split.contest.log',
    'nexus.split.contest.recent',
  ],
  // The waterfall's span: FT's when the host passes no `zoomKey`, else the mode's own.
  'components/Waterfall.tsx:zoomKey': [
    'nexus.waterfall.ft.zoom',
    'nexus.waterfall.tempo.zoom',
    'nexus.waterfall.rtty.zoom',
    'nexus.waterfall.psk.zoom',
    'nexus.waterfall.sstv.zoom',
    'nexus.waterfall.js8.zoom',
    'nexus.waterfall.jtty.zoom',
  ],
  // The Needed board's filter record: its own key as the view and the pop-out, or the key the
  // host of a PANE of it passes (NeededPane — the Phone and CW cockpits', #345, and the
  // Conditions and rail box's, connect/NeededBox).
  'components/NeededPanel.tsx:key': [
    'neededFilters',
    'nexus.phone.neededFilters',
    'nexus.cw.neededFilters',
    'nexus.connect.neededFilters',
  ],
  // The POTA/SOTA board's filters, read and written through its key table (OTA_KEYS): the view's
  // own nine, or the Connect box's nine.
  'components/PotaSotaView.tsx:keys': [
    'nexus.ota.program',
    'nexus.ota.bandFilter',
    'nexus.ota.modeFilter',
    'nexus.ota.continentFilter',
    'nexus.ota.countryFilter',
    'nexus.ota.sortKey',
    'nexus.ota.sortAsc',
    'nexus.ota.hideWorked',
    'nexus.ota.onlyNew',
    'nexus.connect.ota.program',
    'nexus.connect.ota.bandFilter',
    'nexus.connect.ota.modeFilter',
    'nexus.connect.ota.continentFilter',
    'nexus.connect.ota.countryFilter',
    'nexus.connect.ota.sortKey',
    'nexus.connect.ota.sortAsc',
    'nexus.connect.ota.hideWorked',
    'nexus.connect.ota.onlyNew',
  ],
}

const routed = new Set<string>()
const indirect = new Set<string>()
for (const file of sources(SRC)) {
  const rel = relative(SRC, file).replace(/\\/g, '/')
  if (rel === 'features/windowScope.ts') continue // the definition, not a call site
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(/\bsurface(?:Get|Set|Key)\(\s*('[^']*'|"[^"]*"|[A-Za-z_$][\w$]*)/g)) {
    const arg = m[1]
    if (arg.startsWith("'") || arg.startsWith('"')) {
      routed.add(arg.slice(1, -1))
      continue
    }
    const decl = text.match(new RegExp(`\\bconst ${arg}\\s*=\\s*'([^']*)'`))
    if (decl) routed.add(decl[1])
    else indirect.add(`${rel}:${arg}`)
  }
}

/** Every RAW `localStorage.(get|set|remove)Item` in the tree, resolved to the key it names —
 *  literal or `const`-declared. This is the half the `routed` scan structurally cannot see. */
const rawUses: { file: string; key: string; op: string }[] = []
for (const file of sources(SRC)) {
  const rel = relative(SRC, file).replace(/\\/g, '/')
  if (rel === 'features/windowScope.ts') continue // the definition, not a call site
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(
    /localStorage\.(getItem|setItem|removeItem)\(\s*('[^']*'|"[^"]*"|[A-Za-z_$][\w$]*)/g,
  )) {
    const [, op, arg] = m
    if (arg.startsWith("'") || arg.startsWith('"')) {
      rawUses.push({ file: rel, key: arg.slice(1, -1), op })
      continue
    }
    const decl = text.match(new RegExp(`\\bconst ${arg}\\s*=\\s*'([^']*)'`))
    if (decl) rawUses.push({ file: rel, key: decl[1], op })
  }
}

describe('call sites agree with the classification', () => {
  /**
   * THE HALF-MIGRATED KEY — the defect the `routed` scan below is structurally blind to,
   * and the reason this test exists.
   *
   * `routed` is a UNION of every key seen at a `surface*` call. So a key whose READ was
   * migrated and whose WRITE was not still appears in it, and set-equality passes. Proven,
   * not assumed: reverting one `surfaceSet(TAB_KEY, …)` in AwardsJourney.tsx back to a raw
   * `localStorage.setItem` left all 745 tests green.
   *
   * That is the worst-shaped defect available here. The pop-out READS its own key (empty,
   * so it inherits) but WRITES the main window's — so it silently overwrites the main
   * window while appearing to have private state, and nobody sees it until the main window
   * is reopened. Checking raw uses directly is total, and cheap.
   */
  /**
   * COMPLETENESS. Every other test here checks that the keys we CLASSIFIED are handled
   * right; none checks that we classified every key. An unclassified key is an unreviewed
   * key — a new one added next week gets a verdict from nobody, which is the drift this
   * file exists to prevent.
   *
   * `nexus.__probe` is exempt: it is a write-then-delete probe for read-only storage, never
   * persisted, so it has no scope to get wrong.
   *
   * The sessionStorage keys are classified in SESSION_SCOPED and checked by their own scan —
   * this one cannot see them at all (the key reaches `sessionStorage` as a parameter), which
   * is exactly why hand-listing them here had gone stale unnoticed.
   */
  it('classifies every storage key in the tree', () => {
    const EXEMPT = new Set([
      'nexus.__probe', // transient write/delete probe
    ])
    const classified = new Set([...PER_SURFACE, ...SHARED, ...DEDUPE, ...SESSION_SCOPED])
    const seen = new Set<string>()
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(
        /(?:local|session)Storage\.(?:getItem|setItem|removeItem)\(\s*('[^']*'|"[^"]*"|[A-Za-z_$][\w$]*)/g,
      )) {
        const arg = m[1]
        if (arg.startsWith("'") || arg.startsWith('"')) {
          seen.add(arg.slice(1, -1))
          continue
        }
        const decl = text.match(new RegExp(`\\bconst ${arg}\\s*=\\s*'([^']*)'`))
        if (decl) seen.add(decl[1])
      }
    }
    const unclassified = [...seen].filter((k) => !classified.has(k) && !EXEMPT.has(k)).sort()
    expect(unclassified).toEqual([])
  })

  /**
   * The sessionStorage seam, scanned rather than remembered.
   *
   * `useSessionState(key, init)` receives its key as a PARAMETER, so the raw-storage scan
   * above — which resolves only literals and same-file `const`s — sees none of these keys and
   * can never report them unclassified. That blind spot is how the hand-written exemption came
   * to name a renamed key and miss four real ones for four releases.
   *
   * Asserted as SET EQUALITY, so it fails in both directions: a new `useSessionState` key is
   * unclassified until listed, a renamed one breaks its old entry, and a stale entry for a key
   * no longer in the tree fails too. Same contract the `INDIRECT` seams get for `surface*`.
   */
  it('classifies every useSessionState key', () => {
    const sessionKeys = new Set<string>()
    for (const file of sources(SRC)) {
      const text = readFileSync(file, 'utf8')
      // `[^(]*` skips any generic argument (`useSessionState<string[]>('…')`) without
      // tripping over `>` inside it. The helper's own definition takes `key: string`, not a
      // literal, so it never matches itself.
      for (const m of text.matchAll(/useSessionState[^(]*\(\s*'([^']*)'/g)) sessionKeys.add(m[1])
    }
    expect([...sessionKeys].sort()).toEqual([...SESSION_SCOPED].sort())
  })

  it('keeps the sessionStorage keys OUT of the per-surface scope helper', () => {
    // They are already per-webview; routing one through surfaceKey would suffix a key that is
    // private by construction, and the pop-out would silently start from empty.
    expect(SESSION_SCOPED.filter((k) => routed.has(k))).toEqual([])
  })

  it('leaves NO per-surface key on a raw localStorage call', () => {
    const leaks = rawUses
      .filter((u) => PER_SURFACE.includes(u.key))
      .map((u) => `${u.file}: localStorage.${u.op}(${u.key})`)
    expect(leaks).toEqual([])
  })


  it('routes exactly the per-surface keys through the scope helper', () => {
    const all = [...routed, ...Object.values(INDIRECT).flat()]
    expect([...new Set(all)].sort()).toEqual([...PER_SURFACE].sort())
  })

  it('never routes a shared key — that would be silent cross-talk between windows', () => {
    expect([...SHARED, ...DEDUPE].filter((k) => routed.has(k))).toEqual([])
  })

  it('accounts for every pass-through seam', () => {
    expect([...indirect].sort()).toEqual(Object.keys(INDIRECT).sort())
  })

  it('classifies every strip divider’s key — a JSX `storageKey` literal no call-site scan can see', () => {
    // PaneSeam's strip kind stores through `surfaceGet(storageKey)`, so the literal lives in a JSX
    // attribute at each caller and the scan above never meets it: a new divider's key (JS8's
    // waterfall, layout L2) went unclassified and every test stayed green. Every one, found in
    // the source, must be declared as that seam's key and classified per surface.
    const found = new Set<string>()
    for (const file of sources(SRC)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/storageKey="([^"]+)"/g)) found.add(m[1])
    }
    expect(found.size, 'the scan found no divider key at all — it is reading nothing').toBeGreaterThanOrEqual(3)
    expect([...found].sort()).toEqual([...INDIRECT['components/PaneSeam.tsx:storageKey']].sort())
    for (const k of found) expect(PER_SURFACE, `${k} is not classified`).toContain(k)
  })

  it('gives every waterfall host a span key of its own — a JSX `zoomKey` literal no call-site scan can see', () => {
    // Two hosts sharing one key is the defect the key exists to end: a span picked in one mode
    // opened every other mode on it. So each literal is found in the source, claimed by the seam,
    // classified per surface, and passed by exactly one file.
    const found = new Map<string, string[]>()
    for (const file of sources(SRC)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/zoomKey="([^"]+)"/g)) {
        found.set(m[1], [...(found.get(m[1]) ?? []), relative(SRC, file)])
      }
    }
    expect(found.size, 'the scan found no waterfall key at all — it is reading nothing').toBeGreaterThanOrEqual(5)
    expect([...found.keys(), 'nexus.waterfall.ft.zoom'].sort()).toEqual([...INDIRECT['components/Waterfall.tsx:zoomKey']].sort())
    for (const [k, files] of found) {
      expect(PER_SURFACE, `${k} is not classified`).toContain(k)
      expect(files, `${k} is passed by more than one host`).toHaveLength(1)
    }
    const wf = readFileSync(join(SRC, 'components/Waterfall.tsx'), 'utf8')
    expect(wf).toContain("const FT_ZOOM_KEY = 'nexus.waterfall.ft.zoom'")
    expect(wf).toContain('zoomKey = FT_ZOOM_KEY,')
    expect(found.has('nexus.waterfall.ft.zoom'), 'FT is the default; no host passes it').toBe(false)
  })

  it('checks the pass-through seams really carry the keys they claim', () => {
    const panes = readFileSync(join(SRC, 'usePaneWidths.ts'), 'utf8')
    expect(panes).toContain("const KEY_RIGHT = 'tempo-right-rail-w'")
    expect(panes).toContain("const KEY_LEFT = 'tempo-left-rail-w'")
    expect(readFileSync(join(SRC, 'components/ConnectView.tsx'), 'utf8')).toContain(
      "persisted('nexus.connect.intent'",
    )
    for (const [file, key] of [
      ['components/OperateCockpit.tsx', 'nexus.split.operate.waterfall'],
      ['components/CwCockpit.tsx', 'nexus.split.cw.scope'],
      ['components/PhoneCockpit.tsx', 'nexus.split.phone.scope'],
      ['components/Js8Cockpit.tsx', 'nexus.split.js8.waterfall'],
      ['components/RttyCockpit.tsx', 'nexus.split.rtty.waterfall'],
      ['components/PskCockpit.tsx', 'nexus.split.psk.waterfall'],
      ['components/JttyCockpit.tsx', 'nexus.split.jtty.waterfall'],
      ['components/SstvView.tsx', 'nexus.split.sstv.stage'],
      ['components/OperateCockpit.tsx', 'nexus.split.operate.tx'],
      ['components/ConnectView.tsx', 'nexus.split.connect.strip'],
      ['components/Logbook.tsx', 'nexus.split.logbook.globe'],
      ['components/ContestView.tsx', 'nexus.split.contest.log'],
      ['components/ContestLogger.tsx', 'nexus.split.contest.recent'],
    ]) {
      expect(readFileSync(join(SRC, file), 'utf8')).toContain(`storageKey="${key}"`)
    }
    // Conditions' board record: the default is the screen's key, and the stage's is the one other.
    const cond = readFileSync(join(SRC, 'features/conditions/conditionsBoardState.ts'), 'utf8')
    expect(cond).toContain("const KEY = 'nexus.conditions.boards'")
    expect(cond).toContain("export const STAGE_RECORD_KEY = 'nexus.stage.conditions'")
    expect(cond).toContain('export type RecordKey = typeof KEY | typeof STAGE_RECORD_KEY')
    // The per-layout records: the base key is a literal in its module, routed through `layoutKey`, whose Simple
    // form is the base with `-simple` (a hyphen: a dot is the window scope's separator).
    const store = readFileSync(join(SRC, 'features/boards/boardStore.ts'), 'utf8')
    expect(store).toContain("export const BOARD_PLACES_KEY = 'nexus.boards.place'")
    expect(store).toContain('layoutKey(BOARD_PLACES_KEY, layout)')
    const scale = readFileSync(join(SRC, 'useScale.ts'), 'utf8')
    expect(scale).toContain("const MODE_KEY = 'nexus-ui-scale-mode'")
    expect(scale).toContain('layoutKey(MODE_KEY, layout)')
    expect(readFileSync(join(SRC, 'features/layout.ts'), 'utf8')).toContain("return l === 'simple' ? `${key}-simple` : key")
    for (const seam of ['features/boards/boardStore.ts:boardPlacesKey', 'useScale.ts:layoutKey']) {
      const [full, simple] = INDIRECT[seam]
      expect(simple).toBe(`${full}-simple`)
    }
    // The Spots view's remembered lists: each key is passed to the hook, and named in the hand-off's list.
    const spotsBoard = readFileSync(join(SRC, 'components/SpotsPanel.tsx'), 'utf8')
    for (const k of INDIRECT['useRememberedList.ts:key'].filter((k) => k !== 'nexus.spots.workedWindow')) {
      expect(spotsBoard).toContain(`useRememberedList('${k}'`)
    }
    expect(spotsBoard).toContain("const WORKED_WINDOW = 'nexus.spots.workedWindow'")
    expect(spotsBoard).toContain('useRememberedChoice<WorkedWindow>(WORKED_WINDOW,')
    expect(spotsBoard).toContain("REMEMBERED_FILTERS: readonly string[] = ['nexus.spots.hiddenModes', 'nexus.spots.bands']")
    // The Needed board's `key`: its own when nobody passes one, the Phone pane's when it does.
    const needed = readFileSync(join(SRC, 'components/NeededPanel.tsx'), 'utf8')
    expect(needed).toContain("const FILTER_KEY = 'neededFilters'")
    expect(needed).toContain('const filterKey = pane?.filterKey ?? FILTER_KEY')
    const phone = readFileSync(join(SRC, 'components/PhoneCockpit.tsx'), 'utf8')
    expect(phone).toContain("const PHONE_NEEDED_FILTERS = 'nexus.phone.neededFilters'")
    expect(phone).toContain('pane={{ filterKey: PHONE_NEEDED_FILTERS,')
    const cw = readFileSync(join(SRC, 'components/CwCockpit.tsx'), 'utf8')
    expect(cw).toContain("const CW_NEEDED_FILTERS = 'nexus.cw.neededFilters'")
    expect(cw).toContain('pane={{ filterKey: CW_NEEDED_FILTERS,')
    // The POTA/SOTA board's key table: every key the seam claims is a literal in it, the board
    // reads through it and nothing else, and it picks the box's half only as a box.
    const ota = readFileSync(join(SRC, 'components/PotaSotaView.tsx'), 'utf8')
    for (const k of INDIRECT['components/PotaSotaView.tsx:keys']) expect(ota).toContain(`'${k}'`)
    expect(ota).toContain('const keys = pane ? OTA_KEYS.box : OTA_KEYS.view')
    expect(ota).not.toMatch(/surface(?:Get|Set)\(\s*'nexus\.(?:connect\.)?ota\./)
  })

  it('scopes BOTH writers of a key written from two components', () => {
    // nexus.spotlegend is toggled independently by BandMap and BandStrip. Migrating one
    // and not the other leaves a legend toggle that half-works across windows — the exact
    // shape of a partial migration, and invisible to a single-component test.
    for (const file of ['components/BandMap.tsx', 'components/BandStrip.tsx']) {
      const text = readFileSync(join(SRC, file), 'utf8')
      expect(text, file).toContain("surfaceGet('nexus.spotlegend')")
      expect(text, file).toContain("surfaceSet('nexus.spotlegend'")
      expect(text, file).not.toContain("localStorage.getItem('nexus.spotlegend')")
      expect(text, file).not.toContain("localStorage.setItem('nexus.spotlegend'")
    }
  })

  /**
   * The colour-role keys (Settings ▸ Appearance ▸ Colours) reach `localStorage` as
   * `role.storage`, a property of the role table, so the literal scan above cannot see them
   * (the useFieldMode.ts trap). The table is the one source of them, so it is checked here
   * directly: every role's key is classified, and SHARED lists none the table does not have.
   */
  it('classifies every colour-role key, from the role table itself', () => {
    const tableKeys = PALETTE_ROLES.map((r) => r.storage).sort()
    expect(tableKeys.length).toBeGreaterThan(0)
    const classified = [...PER_SURFACE, ...SHARED, ...DEDUPE, ...SESSION_SCOPED]
    expect(tableKeys.filter((k) => !classified.includes(k)), 'unclassified colour-role keys').toEqual([])
    expect(SHARED.filter((k) => k.startsWith('nexus-palette-')).sort()).toEqual(tableKeys)
  })

  /**
   * The scope scale records reach `localStorage` through `SCALE_KEYS[cockpit]`, a table lookup the
   * literal scan above cannot resolve, so the table itself is checked, as the colour roles' is: every
   * key in it is classified SHARED, and SHARED lists no `nexus.scope.` key the table does not have.
   */
  it('classifies every scope scale key, from the key table itself', () => {
    const tableKeys = Object.values(SCALE_KEYS).sort()
    expect(tableKeys.length).toBeGreaterThan(0)
    expect(tableKeys.filter((k) => !SHARED.includes(k)), 'scale keys not classified SHARED').toEqual([])
    expect(SHARED.filter((k) => k.startsWith('nexus.scope.')).sort()).toEqual(tableKeys)
    expect(tableKeys.filter((k) => routed.has(k)), 'a scale key routed per window').toEqual([])
  })

  it('classifies every key exactly once', () => {
    const seen = new Set<string>()
    for (const k of [...PER_SURFACE, ...SHARED, ...DEDUPE]) {
      expect(seen.has(k), `${k} is classified twice`).toBe(false)
      seen.add(k)
    }
  })
})
