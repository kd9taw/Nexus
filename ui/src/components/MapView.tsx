// The Map surface — an offline azimuthal-equidistant "Beam Map" centered on the
// operator's grid, drawn on Canvas2D with d3-geo (no tiles, no WebGL). Beam
// headings are true radials; range rings are real great-circle distance. Colors
// route through the shared tokens (status/need) and the colormap LUT, so color
// means one thing app-wide.
//
// ⚠️ ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Everything this surface
// MEASURES is an invariant technical token and stays here: grids, callsigns, bands,
// modes, bearings, km, MHz, dB, knots, satellite names, CQ zone numbers, the layer and
// projection ids, and the SP/LP path abbreviations below. The prose is in the catalog
// under `map.*`. Nothing drawn on the canvas is prose — every fillText draws a token.
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { callCardTrigger } from './CallCard'
import { useCallMenu } from './useCallMenu'
import { flushSync } from 'react-dom'
import type { AprsStation } from '../api'
import { bandLabelForMhz } from '../band'
import type { OtaMapSpot, PathSegmentNow } from '../types'
import {
  ageFade,
  aprsRedrawMs,
  CATEGORY_VAR,
  resolveSymbol,
  showSymbolAt,
  symbolCategory,
} from '../aprsSymbols'
import { MapLegend, MufLegend } from './MapLegend'
import { geoPath, type GeoPermissibleObjects, type GeoProjection } from 'd3-geo'
import { Crosshair, Layers as LayersIcon, Maximize2, Minimize2, RadioTower, RotateCcw } from 'lucide-react'
import type {
  AuroraOval,
  AuroraPoint,
  PcaView,
  SatView,
  MapSpot,
  MufStation,
  NeedTag,
  PathPrediction,
  PropagationSnapshot,
  Station,
  WorkableCard,
} from '../types'
import { MapInsightRail } from './prop/MapInsightRail'
import { WxChipStack } from './prop/WxChipStack'
import { agoLabel } from './prop/SpaceWxGauges'
import { APRS_LAYERS_OPEN_PX, MapLayersPanel, OVERLAYS_SIDE_BY_SIDE_PX } from './MapLayersPanel'
import type { Theme } from '../useTheme'
import { getAurora, getDeclination, getPca, getSatellites, getLogStats, getOtaMapSpots, getPotaActivator, setWindowFullscreen } from '../api'
import { BEAM_LINE, beamLines, useBeamHeading } from '../features/beamHeading'
import { auroraLight, capLight, lightOnFlat, lightOnRound } from '../features/flatLight'
import type { Field } from '../features/earthFields'
import { HEARD_ON_LIGHT, drawRarityRing, markFit, markRank, needColor, presenceFade, rarityInk, spotFade } from '../features/mapMarks'
import { withErrorToast } from '../toast'
import type { MyPark } from '../api'
import { logSource } from '../features/logSource'
// CQ-zone boundaries (HB9HIL hamradio-zones-geojson, MIT — see NOTICE): bundled
// as a raw asset and fetched lazily so the 2.7 MB never loads until toggled on.
import cqzonesUrl from '../data/cqzones.geojson?url'
import {
  filterSatsToChased,
  isSatChased,
  satChaseKeys,
  satFavOnly,
  setSatFavOnly,
  toggleSatChasing,
  SAT_CHASE_EVENT,
} from '../features/satChase'
import { decollideLabels, placeCalls } from '../features/mapLabels'
import { drawWedgeTags, mostCovered, placeWedgeTags, wedgeFills, wedgeHoverAt, wedgePatches, wedgeRing, wedgeTagSize, wedgesOf, type WedgeTag, type WedgeView } from '../features/openingWedges'
import { drawOwnTag, ownTagFont, ownTagKeep, ownTagSize, placeOwnTag, type Box, type Mark, type OwnTag, type TagSpot } from '../features/ownStationTag'
import { useMapPanels } from './useMapPanels'
import { useRootFontPx } from '../useTextSize'
import { aprsTrail } from '../features/aprsMap'
import {
  CLOSEST_KM,
  REGION_KM,
  STREET_OFFER_KM,
  aprsAgeKey,
  aprsReachKm,
  canPart,
  groupMarks,
  mayGroup,
  pxPerKm,
  ringsFor,
  scaleBar,
  streetZoomForReach,
  zoomForReach,
  type MarkGroup,
} from '../features/aprsMapView'
import { arrowOf, drawAprsStations, drawGridSquares, drawRingNames, howWords, agoWords, stationR, stationRim, wayWords, type PlacedStation } from '../features/aprsMapDraw'
import { AprsGroupButtons, AprsGroupList, AprsMapKey, StreetOffer } from './AprsMapParts'
import { SAT_ICON_RECTS, SAT_ICON_TILT_DEG } from '../features/satIcon'
import { surfaceGet, surfaceHasOwn, surfaceSet } from '../features/windowScope'
import { useStableByKey } from '../features/useStableByKey'
import { loadIntentSetup, saveIntentSetup, type MapChoice } from '../features/intentMapSettings'
import { MapPicker, FLAT_MAP_CHOICES } from './MapPicker'
import {
  gridOnEarth,
  gridToLatLon,
  haversineKm,
  bearingDeg,
  magneticDeg,
  azimuthLabel,
  backendAzimuth,
  type LatLon,
} from '../grid'
import { heatBoost, sectorPulse } from '../features/pulse'
import { CAP_EDGE_INK, auroraEdgeInk, flareInk, inkCss } from '../alertColors'
import { txPaths, rxPaths, type MapPath } from '../features/mapPaths'
import { ribbonFor } from '../features/pathRibbon'
import { useMapStation } from '../features/mapStation'
import { layerNotes, propFacts, type LayerNotes } from '../features/layerNotes'
import { flatEntry } from '../features/conditions/mapLayers'
import type { RibbonInk } from '../features/pathRoute'
import { bandColor as bandInk } from '../bandColors'
import { relLuminance } from '../colormaps'
import {
  APRS_HOME_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  aprsMapCenter,
  viewCentredOn,
  zoomAt,
  heldZoom,
  resizedView,
  graticule,
  makeProjection,
  project,
  rangeRing,
  destinationPoint,
  greatCircle,
  terminator,
  subsolarPoint,
  moonAt,
  inView,
  maidenheadLabels,
  flareRScale,
  flareClass,
  type Projection,
  type MapView3,
} from '../mapGeo'
import { needMeta, satTooltip, spotTooltip } from '../propViz'
import { zoneStamp } from '../features/zoneTime'
import { fmtDistanceKm, useUnits } from '../units'
import { modeClassOf } from '../features/needs'
import { t, type MessageKey } from '../i18n'
import { StateBlock } from './StateBlock'
import { usePaletteKey } from '../usePaletteRoles'
import { STANDARD_MAP, STANDARD_SKY, type MapToken, type SkyToken } from '../features/skins'
import { effectiveMapStyle, mapPaletteFor, useMapStyle } from '../features/mapStyle'
import { useSkinActive } from '../useSkin'
import { mufRings } from '../features/conditions/mufContours'
import { closedByModel, parkBands, reachFrom, ringLines, ringsToDraw } from '../features/conditions/reach'
import {
  DEFAULT_LAYERS,
  INTENT_PRESETS,
  intentMapLayers,
  layersFromStored,
  layersFromValue,
  setIntentMapLayer,
  setIntentMapLayerOpacity,
  withIntentPreset,
  withOwnGlobePicks,
  withoutOthers,
  type Layer,
  type LayerKey,
} from '../features/mapLayerTable'
export { DEFAULT_LAYERS, intentMapLayers, layersFromStored, setIntentMapLayer, setIntentMapLayerOpacity, type Layer, type LayerKey }

/** A stored map pick as a 2-D projection — `null` for 3D, Street or nothing stored. A 2-D-only map (the
 *  POTA pop-out) opens its preset projection instead of a WebGL map it cannot draw. */
function flatPick(map: MapChoice | undefined): Projection | null {
  return map && map !== '3d' && map !== 'street' ? map : null
}
import { MapStylePick } from './MapStylePick'
import { MOON_DISC, SUN_DISC, SUN_REACH, drawMoon, drawSun } from '../features/skyGlyphs'
import { bandRings, flareFootprint, sunWarmth, warmSunInk, XRAY_LIVE_SECS, type FlareNoaa } from '../flareNow'
import { FlareChip } from './prop/FlareChip'
import { AuroraChip, PcaChip } from './prop/CapsChips'
import { auroraPicture, auroraStorm, auroraStormWhy, capPicture, capShown, heldUntil, kpAlert, setAuroraDismissal, sScale, stormLevels, useAuroraDismissal, useWakeAt } from '../capsNow'
import { ARRIVAL_OUTLOOK, KP_FORECAST, SOLAR_REGIONS, useFeed } from '../features/connectFeeds'
import { clampReplay, replayFlux, replayStart, replayWindow, REPLAY_SPAN_SECS } from '../replay'
import { regionsShown, regionsDayLabel, regionsUntil } from '../sunRegions'
import { ReplayBar, ReplayButton } from './prop/ReplayBar'
import { regionWithLimb } from './prop/SunRegionsDisc'
import { useViewportClass, viewportAtLeast } from '../useViewport'
// The base geography (Natural Earth 1:110m/50m/10m by zoom, public domain) and the shaded relief
// laid over the World view's land (Natural Earth's hillshade, public domain). See basemap.ts.
import {
  basemapAt,
  equirectCopies,
  onBasemapLoaded,
  paintEquirect,
  paintProjected,
  paintPicture,
  paintRelief,
  pxPerDegree,
  reliefAlphaFor,
  scaleFor,
  visibleRegion,
} from '../basemap'
import reliefUrl from '../assets/earth-relief.webp'
// THE STREET MAP (features/streetOverlay.ts): MapLibre draws the base map and this file's overlays sit
// on it, through a Mercator locked to MapLibre's camera. Lazy, like the 3-D globe: none of MapLibre
// loads until Street is shown.
import type { StreetCamera, StreetMapHandle, StreetPointer } from './StreetMap'
import type { StreetPack } from '../features/streetPack'
import {
  GRID_LABEL_MIN_PX,
  GRID_LEVELS,
  GRID_LINE_MIN_PX,
  HELD_ZOOM_IN_LIMIT,
  STREET_SCALE_ZOOM,
  WORLD_SCALE_LAYERS,
  gridCells,
  gridEdges,
  gridLevelFor,
  locatorBounds,
  packCovers,
  sameStreetView,
  squareOfCentre,
  streetBounds,
  streetProjection,
  streetShift,
  streetViewOf,
  type Bounds,
  type StreetView,
} from '../features/streetOverlay'
const StreetMap = __STREET_MAP__ ? lazy(() => import('./StreetMap')) : null

/** Connect intent presets — beginner picks a goal once; the map configures
 * itself (projection + default color-by + which layers are on). Soft: the user
 * can still tweak any control afterwards without leaving the intent. */
export type MapIntent = 'dx' | 'pota' | 'casual' | 'vhf' | 'contest' | 'sats' | 'prop'

interface Props {
  myGrid: string
  /** The operator's callsign: the map tags their station with it, and its head names it. Empty, the grid stands in. */
  myCall: string
  theme: Theme
  stations: Station[]
  prop: PropagationSnapshot | null
  selectedCall: string | null
  onSelectCall: (call: string | null) => void
  /** Top award-need tier per heard callsign (uppercased) — colors the map dots
   * the same way the roster/decodes do, so the map shows WHAT you need WHERE. */
  needByCall: Map<string, NeedTag>
  /** Connect intent preset — applied (soft) on change. Omitted = no preset. */
  intent?: MapIntent
  /** This surface exists SOLELY for its `intent` (a dedicated pop-out like the POTA map), so it
   * must NOT inherit another surface's map setup. A general map inherits the primary surface's
   * stored setup on first open (the #199 carry-over via `surfaceGet`) — right when a torn-off
   * Connect map should keep the operator's picks. But on a dedicated surface that inherited value
   * is another surface's setup, and it once silently suppressed this intent's own preset (the
   * POTA map opening with Parks off). Set true to make the preset yield only to a setup saved ON
   * THIS surface (see features/intentMapSettings). Default false keeps every inheriting call
   * site unchanged. */
  dedicatedIntent?: boolean
  /** The map's full-screen toggle changed (the toolbar button, or Escape leaving it). The map
   * hides its OWN chrome by itself; a host that frames it — Connect, with a header, four rail
   * panes and a bottom strip — hides that too, so "full screen" means the whole window. Called
   * on mount with the restored value, so a surface reopens the way it was left. Omitted = the
   * map still goes full-screen, just inside whatever the host already gave it. */
  onFullChange?: (full: boolean) => void
  /** Full screen takes THIS WINDOW to the system's full screen as well (#638) — the dedicated map
   *  pop-out, which has no frame around the map for the in-window mode to clear, so without it the
   *  button would only hide the Layers panel. The same button and Escape bring the window back.
   *  Never set where the map shares its window with anything else (Connect, the main window).
   *  The flag always starts off here: a pop-out reopens at its last normal size. */
  fullScreenWindow?: boolean
  /** The projection, CONTROLLED by a host that owns the map picker (Connect: one picker above the
   *  2-D map and the 3-D globe alike). Given, the map draws exactly this, shows no picker of its
   *  own and never stores a pick — the host does. Omitted, the map owns its projection and puts the
   *  picker (without 3D) in its own toolbar — the dedicated POTA map pop-out. */
  projection?: Projection
  /** The zoom the BEAM map opens on and Reset returns to (a host whose board is about the region round the
   *  grid: mapGeo `beamZoomFor`). Absent, and on every other view, the map opens on the whole Earth. It is
   *  where the map starts, not a limit: the operator zooms out and in from it as from any view. */
  homeZoom?: number
  /** The installed street map to draw when `projection` is `street` (the host checks it can draw:
   *  a pack and WebGL2). Without one, a `street` projection draws the flat map. */
  streetPack?: StreetPack
  /** Where the map's centre was when it last drew, for a host that asks (the street map's download
   *  sheet: "Around the map's centre"); the station where the centre is not on the planet. */
  centreRef?: { current: LatLon | null }
  /** Double-click-to-work a live spot / DXpedition marker: the app's atomic
   * work path (rig → band+mode+freq, cockpit opens). Omitted = gesture off.
   * `program`/`reference` carry a park identity (POTA/SOTA) when the spot is one, so the
   * handler can also tag the hunt target — omitted for a plain spot with no park. */
  onWorkSpot?: (t: {
    call: string
    band: string
    mode: string | null
    skimmed?: string | null
    freqMhz: number | null
    program?: string
    reference?: string
  }) => void
  /** Click a satellite icon → open it in the Satellites section (passes, polar
   * plot, frequencies). Omitted = sat icons are hover-only. */
  onSelectSat?: (name: string) => void
  /** Band focus (from the advisor/openings rail): the heat layer + spot dots
   * highlight THIS band and recede the rest — "where IS this opening?". */
  focusBand?: string | null
  /** Toggle the focused band (from the right-edge insight overlay's band strip /
   * insight rows). Omitted = the overlay's band clicks are inert. */
  onFocusBand?: (band: string) => void
  /** Current path / general modelled outlook, for the overlay's MUF ceiling + heatmap. */
  outlook?: PathPrediction | null
  /** A time (ms) the operator scrubbed the path-over-the-day strip to: the terminator, sun, moon
   * and the selected station's ribbon are drawn at it instead of now. Null/absent = now. The host
   * says so beside the map while it is set. */
  scrubMs?: number | null
  /** Live measured ionosonde MUF fixes (KC2G). When present, the MUF overlay is anchored
   * to real data near each sonde and only falls back to the model out over the oceans. */
  muf?: MufStation[]
  /** GOES long-band X-ray flux (W/m²) — drives the D-RAP flare-blackout layer.
   * The host merges the 60 s fast lane with the prop snapshot (flareAlert.ts). */
  xrayLong?: number | null
  /** What NOAA says beside that flux — the six-hour trace, the flare event and (during a flare)
   *  the D-RAP grid the footprint is drawn from. Null for simulated flux (flareNow.ts). */
  flareNoaa?: FlareNoaa | null
  /** Embedded detail globe (Satellites section): force a clean, locked GLOBE
   * showing just the basemap + the birds, centered on `focusSat`. Suppresses the
   * toolbar, layer panel, and every overlay rail/legend, and never touches the
   * operator's persisted Connect-map projection. */
  embedded?: { focusSat?: string; aprs?: boolean }
  /** APRS stations to plot (the APRS section feeds these; the layer is never
   * polled here). Only those carrying a position are drawn — a status or message
   * packet has nothing to put on a map. */
  /** The STATION roster (not the packet log) — see `AprsStation` for why that distinction matters. */
  aprs?: AprsStation[]
  /** APRS map: every station known, the ones the filter hides too: a packet's path runs through any of them. */
  aprsRoster?: AprsStation[]
  /** Parks-on-the-air activators for the `ota` layer (see `OtaMapSpot` in Rust). */
  ota?: OtaMapSpot[]
  /** Minutes of silence after which a station fades / is dropped, from the same backend read. */
  aprsFadeAfterMin?: number
  aprsTtlMin?: number
  /** Remote capture clock, for APRS ages only. Native wall-clock behavior stays default. */
  aprsNowSec?: number
  /** Click an APRS station icon. Omitted = hover-only. */
  onSelectAprs?: (call: string) => void
  /** Highlighted APRS station (the list selection), drawn accented. */
  selectedAprs?: string | null
  /** APRS map: draw each station's trail (its `track`), held to `aprsTrailMin` minutes (0 = the
   *  whole track the store keeps). */
  aprsTracks?: boolean
  aprsTrailMin?: number
  /** APRS map: name every station (a label with no free spot is left out). Off, only the selection
   *  and the moving stations are named. */
  aprsLabels?: boolean
  /** APRS map: the station kept in the middle of the map; it is re-centred each time the station
   *  reports a new position, and a drag between reports still moves the picture. */
  aprsFollow?: string | null
  /** APRS map: the toolbar's Centre button was pressed — the host drops its follow, if any. */
  onAprsCentre?: () => void
  /** APRS map: the host's own controls (its map picker and filters), at the start of the map's
   *  toolbar, so the toolbar wraps them with the zoom and Centre buttons as one strip. */
  aprsToolbar?: ReactNode
  /** APRS map: drawn over the map canvas, above the Layers panel (the station card, the empty-map
   *  note), so they are placed against the map and not against the toolbar. */
  aprsOverlay?: ReactNode
  /** APRS map: opens the street map's download sheet. Null or absent where there is no street map to offer (one is
   *  installed, or this computer cannot draw one). */
  aprsStreetOffer?: (() => void) | null
  /** Bumped by a host that rewrote this surface's stored map setup (Connect's layouts:
   *  features/connectPresets `mapLayers`, through `setIntentMapLayer`): the map reads its layers
   *  again. */
  layersRev?: number
  /** The map stands on a board whose bar carries its Layers menu and whose boxes stand beside it (the
   *  Conditions boards): its own Layers panel and its Conditions rail start FOLDED, each still one click
   *  away, and an operator's own fold or unfold on record decides from then on. */
  boardHost?: boolean
  /** Why each layer that is on draws nothing now, by the Layers menu's ids (features/layerNotes), for a host whose
   *  bar carries that menu. A stable function: it is told when the reasons change. */
  onLayerNotes?: (notes: LayerNotes) => void
}

/** Where a POINT lands on the map, or null where the map cannot show it: off the projection, or on
 *  the far side of the Globe (mapGeo `inView`). d3 clips a path at the globe's horizon, but it
 *  projects a lone point from the far side straight through the sphere, onto the near face — so a
 *  spot in Sydney, on a globe centred on the Midwest, landed over the eastern Pacific. Every point
 *  marker, point label and hit target on this map is placed through this, the openings' names
 *  included; their wedges are areas, drawn through `path`. */
function placePoint(kind: Projection, proj: GeoProjection, ll: LatLon): [number, number] | null {
  return inView(kind, proj, ll) ? project(proj, ll) : null
}

/** Color for an ionosonde's measured MUF (MHz): a cold→hot scale (blue low → red high)
 * that stays legible as a dot on the dark map — higher MUF = higher band open. Mapped over
 * ~7–30 MHz (40m → 10m), so a green/yellow dot ≈ 20/17m, orange/red ≈ 15/10m. */
function mufDotColor(mhz: number): string {
  const t = Math.max(0, Math.min(1, (mhz - 7) / (30 - 7)))
  const hue = 210 - 210 * t // 210° blue (low) → 0° red (high)
  return `hsl(${hue.toFixed(0)}, 85%, 55%)`
}

/** Flare pulse period (ms) by R-scale — movement = intensity: an R1 breathes
 * lazily, an R3+ pulses urgently. Indexable with r 1–5. */
const FLARE_PULSE_MS = [6000, 4000, 3000, 2000, 1600]
function flarePulsePeriodMs(r: number): number {
  return FLARE_PULSE_MS[Math.max(0, Math.min(4, r - 1))]
}
// Warm ray/sun tones for the flare effects canvas.
const SUN_CORE = 'rgba(255, 244, 214, 0.95)'
const SUN_GLOW = 'rgba(255, 205, 110, 0.75)'
const SUN_FADE = 'rgba(255, 170, 60, 0)'

// FULL-SCREEN (operator request): the map fills its window — on Connect that means the
// header, the four rail panes and the bottom strip go with the Layers panel, so a map on a
// second monitor is all map. Deliberately NOT the Fullscreen API: this is a Tauri window the
// operator already sized and placed, and `requestFullscreen` would take over the whole
// display, hoist the map into the top layer (out of `.app`'s `--ui-zoom` scope, and away from
// every portaled dialog/tooltip), and route Escape through the browser instead of us. Hiding
// the chrome inside the window is the same result with none of that. The one exception is
// the dedicated map pop-out (`fullScreenWindow`): it has no frame to hide, so there the same
// flag also takes the pop-out's own WINDOW to the system's full screen — still not the
// Fullscreen API, so zoom, dialogs and our Escape all stay as they are.
//
// PER-SURFACE, AND — unlike the projection and the layer picks above — WITHOUT THE
// INHERITANCE. Those two are content preferences a torn-off map should carry over; this is a
// statement about ONE WINDOW's shape. Inherited, the primary surface's choice would open a
// brand-new pop-out (the dedicated POTA map included) with its chrome already gone, which
// reads as a rendering fault, not a restored preference. So: this surface's OWN key or off.
const FULL_KEY = 'nexus.connect.mapfull'
function loadFull(): boolean {
  return surfaceHasOwn(FULL_KEY) && surfaceGet(FULL_KEY) === '1'
}

/** Each layer's NAME, looked up when the panel renders rather than at import — the
 * record below is module state, and resolving it here would freeze whichever locale
 * happened to be active when this module first loaded. The layer ids are code. */
const LAYER_LABEL: Record<LayerKey, { labelKey: MessageKey }> = {
  daynight: { labelKey: 'map.layer.daynight.label' },
  sunMoon: { labelKey: 'map.layer.sunMoon.label' },
  relief: { labelKey: 'map.layer.relief.label' },
  muf: { labelKey: 'map.layer.muf.label' },
  mufBands: { labelKey: 'map.layer.mufBands.label' },
  reach: { labelKey: 'map.layer.reach.label' },
  aurora: { labelKey: 'map.layer.aurora.label' },
  flare: { labelKey: 'map.layer.flare.label' },
  pca: { labelKey: 'map.layer.pca.label' },
  coast: { labelKey: 'map.layer.coast.label' },
  states: { labelKey: 'map.layer.states.label' },
  grid: { labelKey: 'map.layer.grid.label' },
  gridLabels: { labelKey: 'map.layer.gridLabels.label' },
  cqzones: { labelKey: 'map.layer.cqzones.label' },
  coverage: { labelKey: 'map.layer.coverage.label' },
  sats: { labelKey: 'map.layer.sats.label' },
  aprs: { labelKey: 'map.layer.aprs.label' },
  rings: { labelKey: 'map.layer.rings.label' },
  beam: { labelKey: 'map.layer.beam.label' },
  heat: { labelKey: 'map.layer.heat.label' },
  openings: { labelKey: 'map.layer.openings.label' },
  liveSpots: { labelKey: 'map.layer.liveSpots.label' },
  stations: { labelKey: 'map.layer.stations.label' },
  paths: { labelKey: 'map.layer.paths.label' },
  onlyStation: { labelKey: 'map.layer.onlyStation.label' },
  txPaths: { labelKey: 'map.layer.txPaths.label' },
  rxPaths: { labelKey: 'map.layer.rxPaths.label' },
  dxped: { labelKey: 'map.layer.dxped.label' },
  ota: { labelKey: 'map.layer.ota.label' },
}
const layerLabel = (k: LayerKey): string => t(LAYER_LABEL[k].labelKey)
// The satellite-detail mini-globe (embedded mode) shows JUST the bird on a clean
// planet: the basemap (day/night + coastline + graticule) plus the sat layer, and
// nothing else — no spots, stations, MUF, rings, or space-weather overlays.
const EMBED_LAYERS: Record<LayerKey, Layer> = (() => {
  const on = new Set<LayerKey>(['daynight', 'relief', 'coast', 'grid', 'sats'])
  const out = {} as Record<LayerKey, Layer>
  for (const k of Object.keys(DEFAULT_LAYERS) as LayerKey[]) {
    out[k] = { ...DEFAULT_LAYERS[k], visible: on.has(k) }
  }
  return out
})()
// The APRS section's map: a clean planet with terrain and borders (APRS is a
// LOCAL, terrestrial picture — states matter, the greyline does not) plus the
// station layer. Same embedded contract as the satellite globe: no toolbar, no
// rails, and the operator's persisted Connect-map layer choices are untouched.
const APRS_EMBED_LAYERS: Record<LayerKey, Layer> = (() => {
  const on = new Set<LayerKey>(['relief', 'coast', 'states', 'grid', 'aprs'])
  const out = {} as Record<LayerKey, Layer>
  for (const k of Object.keys(DEFAULT_LAYERS) as LayerKey[]) {
    out[k] = { ...DEFAULT_LAYERS[k], visible: on.has(k) }
  }
  return out
})()
/** The layers the APRS map offers in its Layers panel: the base map, the grid and its labels (APRS
 *  speaks in grid squares), the satellites (the ISS and other birds carry APRS digipeaters) and
 *  the stations. Everything else stays as APRS_EMBED_LAYERS has it: off. */
const APRS_LAYER_CHOICES: readonly LayerKey[] = ['relief', 'coast', 'states', 'grid', 'gridLabels', 'sats', 'aprs']
/** Where the APRS map's layer picks are kept, per window: `{ <layer>: boolean }`. */
const APRS_LAYERS_KEY = 'nexus.aprs.map.layers'
function loadAprsLayers(): Record<LayerKey, Layer> {
  let raw: unknown = null
  try {
    raw = JSON.parse(surfaceGet(APRS_LAYERS_KEY) ?? 'null')
  } catch {
    raw = null
  }
  const out = { ...APRS_EMBED_LAYERS }
  if (typeof raw !== 'object' || raw === null) return out
  for (const k of APRS_LAYER_CHOICES) {
    const v = (raw as Record<string, unknown>)[k]
    if (typeof v === 'boolean') out[k] = { ...out[k], visible: v }
  }
  return out
}
/** MapLibre's own last zoom. */
const STREET_MAX_ZOOM = 22
const RINGS_KM = [1000, 3000, 5000, 10000]

/** `SP` / `LP` — the ham abbreviations for the short and long great-circle path. Technical
 * tokens, not prose: they are the same two letters on the air in every language, exactly
 * like the Q-codes on a logbook row. The BUTTON TITLES beside them are prose and are in the
 * catalog. */
const PATH_SP = 'SP'
const PATH_LP = 'LP'
/** The ink of each ribbon stretch: the polar cap and the grey line, then what a flare or a proton
 * event hits on the drawn band NOW (features/pathNow; weakened ≥ 1 dB / out ≥ 10 dB on a vertical
 * pass, the flare rings' lines; ≥ 1 dB of proton absorption). */
const STRETCH_INK: Record<PathSegmentNow['kind'], string> = {
  polar: '--route-polar',
  grey: '--route-grey',
  flareWeak: '--route-flare-weak',
  flareOut: '--route-flare-out',
  pca: '--route-pca',
}

// Cartographic palette — a map should read as a MAP (filled land + ocean), not a
// wireframe. The basemap's colours are THEME TOKENS (styles.css MAP BASEMAP): the standard
// basemap (features/skins.ts STANDARD_MAP) is a light atlas palette, the same in both UI themes,
// so the greyline's night shading reads on its day side, and a dark built-in theme brings its
// own. Read at bake like every other token here; STANDARD_MAP is also what paints where no
// sheet is loaded. Globe (orthographic) 3D shading: a lit ocean highlight toward the top-left
// light source, deepening to a dark limb, plus an atmospheric rim glow and a star field — turns
// the flat disc into a planet floating in space without any WebGL.
const mapInk = (token: MapToken) => cssVar(token, STANDARD_MAP[token])
/** The sun's and the moon's inks (styles.css MAP SKY): one value each in every theme, read like the
 *  basemap's. */
const skyInk = (token: SkyToken) => cssVar(token, STANDARD_SKY[token])
const MAP_ATMO = 'rgba(104, 168, 226, 0.55)' // atmosphere glow at the limb
/** ⭐ MARKER HALO — how "brighter" is done WITHOUT touching the colour scheme.
 *  A band-coloured dot competes with whatever it lands on: a 40 m blue dot on the deep-sea
 *  blue (#0f2334) and a 20 m green dot on the continental green (#364a3c) are close enough
 *  in value to disappear at a distance, which is what "hard to see" means on a wall display.
 *  Saturating the palette would fix that by changing the colours the operator said they like;
 *  a dark outline fixes it by raising the CONTRAST STEP at the marker's edge, so every dot
 *  keeps its exact hue and reads against land, sea, relief raster and greyline alike. Darker
 *  than the standard basemap's --map-ocean-deep so it separates even from the globe's own limb.
 *  Exported for the 3-D globe's sun and moon, which are the same glyphs (features/skyGlyphs). */
export const MARKER_HALO = 'rgba(2, 7, 12, 0.9)'
/** The greyline's night side, a near-black laid over the basemap in stacked twilight caps, and the
 *  day/night line in warm gold (the twice-daily greyline DX window). Exported for the map-style
 *  contrast guard (features/mapStyle.test.ts): both must read on every basemap. */
export const NIGHT_INK = 'rgb(4, 8, 20)'
/** How strongly a dark map's coasts and borders are laid once more over its night side (times the day/night layer's own
 *  strength): at least 2 : 1 on the darkest map in full night, and never lighter than by day. */
export const NIGHT_LINES = 0.7
export const GREYLINE_INK = 'rgba(255, 200, 110, 0.9)'
/** ⭐ A LABEL'S HALO FOLLOWS ITS INK. MARKER_HALO under a label is the contrast step that lifts a
 *  LIGHT ink off the map (the dark theme's --text, a band colour). The light theme letters its labels
 *  in DARK inks (--text #14202e, --accent #0174ab), and a near-black halo under a near-black ink is a
 *  blot the letters drown in (1.2:1). So each label is haloed in whichever of the two halos stands
 *  further from its own ink by WCAG contrast: MARKER_HALO, or this white twin of it. The ink decides,
 *  not the theme: the band and need colours are light inks in every theme, and keep the dark halo.
 *  The two cross at an ink luminance of about 0.18, and every ink a dark theme letters a label in sits
 *  above it, so the dark themes keep MARKER_HALO on every label and do not change by a pixel
 *  (MapView.labelHalo.contrast.test.tsx holds that, and 4.5:1 for every label, over every theme). */
const LABEL_HALO_LIGHT = 'rgba(255, 255, 255, 0.9)'
/** A colour as a canvas hands it back (#rrggbb, or rgba() when translucent) as its RGB, alpha left
 *  out; null for anything else. */
function rgbOf(c: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(c)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}
// Each halo's own luminance: the alpha (0.9) is the same on both, so it does not move the choice.
const Y_HALO_DARK = relLuminance(rgbOf(MARKER_HALO)!)
const Y_HALO_LIGHT = relLuminance(rgbOf(LABEL_HALO_LIGHT)!)
/** HOW THE NIGHT SIDE IS SHADED on a basemap whose land is `land`: four stacked twilight caps, each
 *  laid at `alpha` (times the layer's opacity) in `ink`. On a light map (Atlas, the light themes) it is
 *  NIGHT_INK at 0.2, as it always was. A dark map's land is already near the bottom of the scale, so the
 *  same near-black barely showed there (Midnight's night land stood 0.046 OKLab lightness off its day
 *  land): a dark map shades in black at 0.3 a cap, about twice the step, and still light enough
 *  that the coasts, the grid and the rings under it stand off the night land. features/mapStyle.test.ts
 *  holds both, and everything drawn over the night side, on Dark and every dark built-in theme. */
export function nightShadeFor(land: string): { ink: string; alpha: number } {
  const c = rgbOf(land)
  return c && relLuminance(c) < 0.1 ? { ink: NIGHT_DARK_INK, alpha: 0.3 } : { ink: NIGHT_INK, alpha: 0.2 }
}
const NIGHT_DARK_INK = 'rgb(0, 0, 0)'
/** The halo for a label lettered in `ink`. An ink it cannot read keeps MARKER_HALO, as every label did. */
function labelHalo(ink: string): string {
  const c = rgbOf(ink)
  if (!c) return MARKER_HALO
  const y = relLuminance(c)
  return (y + 0.05) / (Y_HALO_DARK + 0.05) >= (Y_HALO_LIGHT + 0.05) / (y + 0.05) ? MARKER_HALO : LABEL_HALO_LIGHT
}

/** ⭐ MARKER SCALE — one factor, derived from the canvas, applied to every station/spot/park/
 *  satellite/APRS/QTH marker and its label.
 *
 *  WHY IT IS SIZE-DERIVED AND NOT A SETTING. The same MapView renders in an embedded detail
 *  globe a few hundred px across and popped out full screen on a second monitor; a fixed
 *  radius that reads at arm's length in a pane is a speck at 2560 px viewed across a shack.
 *  Growing the markers with the surface is the thing the operator actually asked for ("larger
 *  ... easier to see", running it full screen on a separate monitor) and it costs no control.
 *
 *  WHY IT IS NOT ZOOM-BLIND. `w`/`h` here are the canvas's LAYOUT px, and the app magnifies
 *  with `.app { zoom: var(--ui-zoom) }` — so raising UI zoom shrinks the layout box and this
 *  factor, exactly cancelling the zoom that is already enlarging the whole canvas. Apparent
 *  marker size therefore depends on the physical size of the map, not on how it was reached.
 *
 *  FLOOR 1: never smaller than what shipped, so no existing surface loses density.
 *  CEILING 1.9: past that the dots start to merge into blobs in a busy DX opening. */
export function markerScaleFor(w: number, h: number): number {
  const m = Math.min(w, h)
  if (!(m > 0)) return 1
  return Math.max(1, Math.min(1.9, m / 560))
}

/** ⭐ HOVER-CARD PLACEMENT — the three properties the card has to hold at once.
 *
 *  (1) NEVER COVER THE MARKER. The card is what explains the icon under the pointer; a card
 *      big enough to read at a distance is big enough to swallow the thing it describes.
 *      Vertical placement is decided FIRST and is the property that holds this: below the
 *      marker when there is room, flipped above when there is not. Because the card's band
 *      then excludes the marker's row, horizontal clamping afterwards can move it freely
 *      without ever sliding back over the icon.
 *  (2) STAY INSIDE THE MAP. Near an edge — and a full-screen map has four of them full of
 *      markers — an unclamped card is half off-screen, which is worse than a small one.
 *  (3) BE STABLE. `ax`/`ay` are the MARKER's projected position, not the cursor's, so this
 *      returns the same point for every pixel of a hit target. See the call site.
 *
 *  `cw`/`ch` are 0 on the first render (nothing measured yet); the flips then simply do not
 *  fire and the layout effect corrects before paint. Degenerate case — a box too short for
 *  the card either way — clamps and is allowed to overlap: there is no non-overlapping answer.
 */
export function placeHoverCard(o: {
  /** Marker anchor, canvas layout px. */
  ax: number
  ay: number
  /** Measured card size, layout px (0 = not measured yet). */
  cw: number
  ch: number
  /** Canvas box, layout px. */
  vw: number
  vh: number
  /** Radius to keep clear around the marker (its drawn size / hit target). */
  clear: number
}): { left: number; top: number } {
  const pad = 6
  const gap = Math.max(10, o.clear)
  let top = o.ay + gap
  if (o.ch > 0 && top + o.ch + pad > o.vh) {
    const above = o.ay - gap - o.ch
    top = above >= pad ? above : Math.max(pad, Math.min(top, o.vh - o.ch - pad))
  }
  let left = o.ax + gap
  if (o.cw > 0) left = Math.max(pad, Math.min(left, Math.max(pad, o.vw - o.cw - pad)))
  return { left, top }
}

// Per-band spot colors (low bands cool → high bands warm), so the live-spot
// firehose reads by band at a glance. "Heard me" spots override to green.
export const BAND_COLOR: Record<string, string> = {
  '160m': '#7c5cff',
  '80m': '#5c7cff',
  '40m': '#3aa0ff',
  '30m': '#2bd4c0',
  '20m': '#3ddc6a',
  '17m': '#9bdc3d',
  '15m': '#ffcc44',
  '12m': '#ff9d3d',
  '10m': '#ff6d3d',
  '6m': '#ff4d6d',
  '4m': '#ff4da6',
  '2m': '#d24dff',
  '70cm': '#b04dff',
  '33cm': '#a24dff',
  '23cm': '#944dff',
}
const bandColor = (b: string): string => BAND_COLOR[b] ?? '#8aa0b0'
export const GETTING_OUT = '#3ddc6a' // a station that heard ME

// TX/RX path lines (`features/mapPaths.ts` decides WHICH stations earn one). TX reuses
// GETTING_OUT so "green = they heard me" means one thing on dots and lines alike; RX is a
// quiet cool grey-blue because it is the bigger, less newsworthy set and must recede under
// the spots it connects. The two DASH patterns are a redundant, CVD-safe channel — the same
// habit as the station dots encoding SNR as size on top of color.
export const PATH_RX = '#8fb8d8'
const PATH_TX_DASH = [5, 4] // dashes — "getting out"
const PATH_RX_DASH = [1, 3] // dots — "hearing"

/** #rrggbb → rgba(r,g,b,0) — a zero-alpha gradient end stop of the SAME hue.
 * 'transparent' is rgba(0,0,0,0): fine under 'lighter' compositing but it dirties
 * the falloff to gray if the composite mode ever changes. Same-hue is robust. */
function fadeStop(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return 'rgba(0,0,0,0)'
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0)`
}

// Memoized per token: 24 call sites, several inside the per-station / per-APRS
// draw loops — hundreds of live getComputedStyle reads per frame at full map,
// worst during a big opening when the frame budget is already gone. The values
// are pure theme tokens, so the cache empties when the theme changes (below).
const cssVarCache = new Map<string, string>()
/** Where the tokens are read: <html>, or the map's display-well probe while it paints a Dark map
 *  (features/mapStyle: a Dark map's markers are the dark palette's, in either UI theme). Set by each
 *  draw, right after it empties the cache, and every read below happens inside that draw. */
let cssVarScope: Element | null = null
export function invalidateCssVarCache(scope: Element | null = null): void {
  cssVarCache.clear()
  cssVarScope = scope
}
/** The element the ink reader holds now, or null (for tests: an unmounted map leaves it null). */
export function heldInkScope(): Element | null {
  return cssVarScope
}
function cssVar(name: string, fallback = '#888'): string {
  const hit = cssVarCache.get(name)
  if (hit !== undefined) return hit
  // The scope inherits every token it does not declare, so a browser answers from it alone; the root
  // is asked as well for a DOM that does not inherit custom properties (jsdom).
  const v =
    (cssVarScope && getComputedStyle(cssVarScope).getPropertyValue(name).trim()) ||
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
    fallback
  cssVarCache.set(name, v)
  return v
}
function snrToken(snr: number): { v: string; r: number } {
  if (snr >= -12) return { v: '--snr-strong', r: 5 }
  if (snr >= -22) return { v: '--snr-marginal', r: 4 }
  return { v: '--snr-weak', r: 3 }
}

export function MapView({
  myGrid,
  myCall,
  theme,
  stations: stationsProp,
  prop,
  selectedCall,
  onSelectCall,
  needByCall,
  intent,
  dedicatedIntent = false,
  onFullChange,
  fullScreenWindow = false,
  projection,
  homeZoom,
  streetPack,
  centreRef,
  onWorkSpot,
  onSelectSat,
  aprs,
  ota,
  aprsRoster = aprs,
  onSelectAprs,
  selectedAprs,
  aprsFadeAfterMin = 20,
  aprsTtlMin = 60,
  aprsNowSec,
  aprsTracks = false,
  aprsTrailMin = 0,
  aprsLabels = false,
  aprsFollow = null,
  onAprsCentre,
  aprsToolbar,
  aprsOverlay,
  aprsStreetOffer = null,
  focusBand = null,
  onFocusBand,
  outlook = null,
  scrubMs = null,
  muf,
  xrayLong = null,
  flareNoaa = null,
  embedded,
  layersRev = 0,
  boardHost = false,
  onLayerNotes,
}: Props) {
  // The roster, CONTENT-keyed. App sends a new array on every 300 ms snapshot whether or not
  // anything was decoded; `placed`, `rxLines`, `selStation` and the draw effect all key on this,
  // so identity-keyed they cleared and redrew the whole canvas ~3×/s for identical content.
  const stations = useStableByKey(stationsProp, JSON.stringify(stationsProp))
  // A right-click on the selected station's name: the call menu every list shares (Best times first).
  const callMenu = useCallMenu()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  // Flare effects overlay (the animated sun + rays) — a separate transparent
  // canvas so the ~20 fps animation never forces the heavy base map to redraw.
  const fxRef = useRef<HTMLCanvasElement>(null)
  // Measured ionosonde fixes with a usable MUF → the MUF overlay's live anchor.
  const mufStations = useMemo(
    () =>
      (muf ?? [])
        .filter((s) => s.mufMhz != null)
        .map((s) => ({ lat: s.lat, lon: s.lon, muf: s.mufMhz as number })),
    [muf],
  )
  // THE MUF RINGS, one per band, from the same sounders (features/conditions/mufContours).
  const mufRingLines = useMemo(() => mufRings(muf ?? []), [muf])
  // THE OPERATOR'S SETUP FOR THIS INTENT (features/intentMapSettings): what they left here, or —
  // the first time this intent is used on this surface — its preset, over what was chosen on this
  // window's 3-D globe (`withOwnGlobePicks`). The embedded detail/APRS maps
  // force their own projection and layers and never read or write it (they are transient insets;
  // touching it would fight the operator's real Connect map).
  const [initialSetup] = useState(() =>
    !embedded && intent ? loadIntentSetup(intent, dedicatedIntent) : null,
  )
  const [ownKind, setKind] = useState<Projection>(() =>
    embedded ? 'globe' : flatPick(initialSetup?.map) ?? (intent ? INTENT_PRESETS[intent].kind : 'globe'),
  )
  // The satellite detail globe is locked to the Globe; the APRS map takes its host's pick.
  const kind: Projection = embedded && !embedded.aprs
    ? 'globe'
    : projection === 'street' && !streetPack
      ? 'world'
      : (projection ?? ownKind)
  const [colorBy, setColorBy] = useState<'need' | 'snr'>(
    () => initialSetup?.colorBy ?? (intent ? INTENT_PRESETS[intent].colorBy : 'need'),
  )
  const [pathMode, setPathMode] = useState<'sp' | 'lp'>('sp')
  // The station hover line, the satellite hover and the path figure give their distances in
  // the operator's units.
  const units = useUnits()
  // The operator's ticks (`picks`), and the table as it is drawn (`layers`): the same, but for Only the station you
  // work, which leaves the other stations out without touching their ticks.
  const [picks, setLayers] = useState(() =>
    embedded
      ? embedded.aprs
        ? loadAprsLayers()
        : EMBED_LAYERS
      : (layersFromValue(initialSetup?.layers) ??
        (intent
          ? withIntentPreset(withOwnGlobePicks(DEFAULT_LAYERS), intent)
          : withOwnGlobePicks(DEFAULT_LAYERS))),
  )
  const layers = useMemo(() => withoutOthers(picks), [picks])
  // SWITCHING INTENT restores that intent's setup — or applies its preset if it has never been used
  // here. Done DURING RENDER (React's "adjust state when a prop changes" pattern), not in an effect:
  // the persist effect below then never sees the new intent paired with the old intent's state, so
  // it can never write one intent's picks into another's record. An intent never used here starts from the same
  // table a first mount does, never from the intent shown before it: a preset applied over the last board's table
  // carried that board's Reach rings, parks and paths onto every board opened after it.
  const [setupIntent, setSetupIntent] = useState(intent)
  if (!embedded && intent && intent !== setupIntent) {
    setSetupIntent(intent)
    const saved = loadIntentSetup(intent, dedicatedIntent)
    setKind(flatPick(saved?.map) ?? INTENT_PRESETS[intent].kind)
    setColorBy(saved?.colorBy ?? INTENT_PRESETS[intent].colorBy)
    setLayers(layersFromValue(saved?.layers) ?? withIntentPreset(withOwnGlobePicks(DEFAULT_LAYERS), intent))
  }
  // A HOST THAT REWROTE THE STORED LAYERS (a Connect layout turning one on: `setIntentMapLayer`) bumps
  // `layersRev`, and the map reads them again — during render, like the intent switch above, so the
  // persist effect below never writes the old table back over the new one.
  const [seenLayersRev, setSeenLayersRev] = useState(layersRev)
  if (!embedded && intent && layersRev !== seenLayersRev) {
    setSeenLayersRev(layersRev)
    const saved = loadIntentSetup(intent, dedicatedIntent)
    setLayers((L) => layersFromValue(saved?.layers) ?? L)
  }
  // Full screen: everything but the map goes. The embedded detail globe has no chrome to
  // hide and no toolbar to hold the way back, so it is never full-screen.
  const [full, setFull] = useState(() => !embedded && !fullScreenWindow && loadFull())
  // The Layers panel, peeked while full-screen. Transient by design: full screen means the
  // panel is away, and re-hiding it on the way in/out is what makes ONE button the whole
  // story. It comes back as the same overlay it always is (see `.map-layers`) so peeking at
  // a layer never re-flows the canvas — a 200 px shove would re-project and repaint the
  // whole map twice for a checkbox.
  const [layersPeek, setLayersPeek] = useState(false)
  const setFullScreen = (on: boolean) => {
    setFull(on)
    setLayersPeek(false)
    surfaceSet(FULL_KEY, on ? '1' : '0')
  }
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<{ x: number; y: number; text: string; info?: boolean } | null>(null)
  // The hovered feature's call — drives the on-canvas hover ring (changes only
  // on target enter/leave, so it never redraws per mouse-move) — and whether a
  // drag is IN PROGRESS (cursor turns 'grabbing' only then; the resting cursor
  // is a normal arrow so precision clicking feels like clicking).
  /** The openings' names as last drawn, and the view they were drawn in, for the hover. */
  const wedgeTagsRef = useRef<{ tags: WedgeTag[]; view: WedgeView } | null>(null)
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  // Last pointer-up (time+pos) — lets pointer-up swallow the 2nd click of a dblclick.
  const lastUpRef = useRef<{ t: number; x: number; y: number } | null>(null)
  // Reused offscreen canvas for the heat layer — allocating one per draw frame
  // would churn GC for nothing.
  const heatCanvasRef = useRef<HTMLCanvasElement | null>(null)
  // Same reuse for the flare-absorption field's offscreen canvas.
  const flareCanvasRef = useRef<HTMLCanvasElement | null>(null)
  // The aurora and the polar cap as light, each on a canvas that is drawn again only when `deps` change.
  const lightsRef = useRef(new Map<string, { canvas: HTMLCanvasElement; step: number; deps: readonly unknown[] }>())
  // The cached base map (see "THE BASE MAP IS CACHED" in the draw effect) and the inputs it was
  // drawn from, with where its lettering (grid names, zone numbers) stands. `lines`: on a dark map with its night side
  // shown, the coasts and borders as a picture of their own, and `cut` the same cut to the night and round the marks and names
  // of `cutAt`.
  const baseRef = useRef<{ canvas: HTMLCanvasElement | null; lines: HTMLCanvasElement | null; cut: HTMLCanvasElement | null; cutAt: string | null; deps: readonly unknown[]; letters: Box[] }>({
    canvas: null,
    lines: null,
    cut: null,
    cutAt: null,
    deps: [],
    letters: [],
  })
  // The colour roles (Settings ▸ Appearance ▸ Colours) move --accent and the SNR greens/ambers
  // this map paints; a draw dependency like `theme`, so a new pick repaints with fresh tokens.
  // The key also moves with Night and with a built-in theme, which retune the base map's own
  // tokens (a dark theme's basemap, the grid's --border-soft), so the base cache is keyed on it too.
  const colourRoles = usePaletteKey()
  // THE MAP STYLE (Map layers ▸ Map style; features/mapStyle): this window's pick paints the basemap
  // in its own palette, and no pick leaves it to the theme's tokens, as before. A Dark map reads its
  // marker inks from `inkWellRef`, a display well (the dark palette), so the light theme's dark inks
  // never land on dark land. The 3-D globe does not read it.
  const [mapStyle, setMapStyle] = useMapStyle()
  // What the map paints: the pick, else the theme's default (Night under the near-black palette).
  const paintStyle = effectiveMapStyle(mapStyle, useSkinActive(), theme)
  const stylePalette = mapPaletteFor(paintStyle)
  // A LIGHT map: Atlas, pinned or by a light theme, and the street map under a light theme (it follows the theme alone).
  const lightMap = kind === 'street' ? theme === 'light' : paintStyle === 'atlas' || (paintStyle === null && theme === 'light')
  const inkWellRef = useRef<HTMLSpanElement>(null)
  // Opening-pulse tick: the main nowMs clock is a 60 s greyline tick, far too
  // coarse to animate the heat pulse (it froze the sine). Run a 1 s tick ONLY
  // while the heat layer is on AND an opening is actually detected — an idle map
  // never redraws for a pulse nobody can see. (The flare layer shares the tick:
  // its absorption field breathes on the same 1 s cadence while a flare is live.)
  const [pulseTick, setPulseTick] = useState(0)
  // ⭐ The APRS map's OWN clock — see `aprsRedrawMs` for why it has to exist. The shared pulse tick
  // above is gated on layers the APRS embed never enables, and `nowMs` is a 60 s clock, so without
  // this the canvas can hold a stale picture for a whole minute.
  const [, setAprsTick] = useState(0)
  // ★/All chip state + star-set revision, synced by SAT_CHASE_EVENT so a flip
  // on ANY surface (this Layers panel, the Passes pane, the Satellites section)
  // repaints the sky and the chip immediately — the draw itself still reads
  // storage (the one source of truth); these only trigger the rerender.
  const [satFav, setSatFav] = useState(() => satFavOnly())
  const [satChaseRev, setSatChaseRev] = useState(0)
  useEffect(() => {
    const onChange = () => {
      setSatFav(satFavOnly())
      setSatChaseRev((r) => r + 1)
    }
    window.addEventListener(SAT_CHASE_EVENT, onChange)
    return () => window.removeEventListener(SAT_CHASE_EVENT, onChange)
  }, [])
  const hasOpening = (prop?.openings?.length ?? 0) > 0
  // Flare PREVIEW: release builds have no devtools, so the operator needs an
  // in-app way to SEE the layer on a quiet sun. The Layers-panel button
  // simulates an X2 for 60 s — map visuals only (chip says PREVIEW; no
  // toasts/beeps ever fire from a preview, those watch the real feed).
  const [flarePreview, setFlarePreview] = useState(false)
  useEffect(() => {
    if (!flarePreview) return
    const id = setTimeout(() => setFlarePreview(false), 60_000)
    return () => clearTimeout(id)
  }, [flarePreview])
  const xrayEff = flarePreview ? 2e-4 : xrayLong
  // NOAA's picture of the flare (grid, event, trace) — never beside the simulated Preview flux.
  const noaaNow = flarePreview ? null : flareNoaa
  // Interactive view: zoom (wheel), Globe rotation + flat-map pan (drag). Reset
  // when the projection changes (rotation/pan don't carry across projections).
  // The APRS map opens on the LOCAL picture — see APRS_HOME_ZOOM for why a whole
  // planet is the wrong opening view for a 2 m packet section.
  const DEFAULT_VIEW: MapView3 = {
    zoom: embedded?.aprs ? APRS_HOME_ZOOM : kind === 'aeqd' && homeZoom != null ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, homeZoom)) : 1,
    rotate: null,
    panX: 0,
    panY: 0,
  }
  const [view, setView] = useState<MapView3>(DEFAULT_VIEW)
  const dragRef = useRef<{ x: number; y: number; base: MapView3; moved: boolean } | null>(null)
  // A new home (the host's board changed under the same view) is a new opening view, as a new projection is.
  // The APRS map keeps its reach instead (`aprsFit` below).
  useEffect(() => {
    if (!embedded?.aprs) setView(DEFAULT_VIEW)
  }, [kind, homeZoom]) // eslint-disable-line react-hooks/exhaustive-deps
  // THE STREET CAMERA (features/streetOverlay.ts). `streetView` is the camera the overlays are drawn
  // at: state, so a change redraws them. `liveViewRef` is where MapLibre is this instant and
  // `drawnViewRef` where the overlay canvases were last drawn. Two views of one Mercator differ only by
  // a scale and a shift, so a CSS transform (`lockOverlay`) puts the drawn picture on the map exactly,
  // in every frame MapLibre paints. WHILE THE MAP MOVES (a drag, an animated pan or zoom, the drift
  // after a drag) its motion redraws nothing: the transform holds the picture on the map, and the
  // camera becomes `streetView`, one redraw, only once the map stops (operator ruling 2026-10-05: a
  // redraw in every frame made a pan with the overlays on several times slower than the street map
  // alone). A ZOOM-IN is the exception: holding the picture magnifies it, and the offset of its lines
  // with it, so it is redrawn in the very frame it would show more than HELD_ZOOM_IN_LIMIT larger than
  // drawn (operator ruling 2026-10-05). Pans and zoom-outs stay held.
  const [streetView, setStreetView] = useState<StreetView | null>(null)
  const liveViewRef = useRef<StreetView | null>(null)
  const drawnViewRef = useRef<StreetView | null>(null)
  const streetMovingRef = useRef(false)
  const streetRef = useRef<StreetMapHandle>(null)
  const aprsGroupsRef = useRef<HTMLDivElement>(null)
  const lockOverlay = () => {
    const drawn = drawnViewRef.current
    const live = liveViewRef.current
    const t = drawn && live ? streetShift(drawn, live) : null
    const css = t && (t.s !== 1 || t.x !== 0 || t.y !== 0) ? `translate(${t.x}px, ${t.y}px) scale(${t.s})` : ''
    for (const el of [canvasRef.current, fxRef.current, aprsGroupsRef.current]) if (el && el.style.transform !== css) el.style.transform = css
  }
  // StreetMap calls this from MapLibre's own frame, and with null when its map goes.
  const onStreetCamera = (cam: StreetCamera | null) => {
    const v = cam ? streetViewOf(cam) : null
    liveViewRef.current = v
    streetMovingRef.current = cam?.moving ?? false
    // Only the operator moves this map, by hand or by a button.
    if (cam?.moving) aprsFitted.current = true
    lockOverlay()
    const commit = () => setStreetView((prev) => (sameStreetView(prev, v) ? prev : v))
    const drawn = drawnViewRef.current
    if (!cam?.moving) commit()
    // Synchronous, so the redraw lands before this frame is shown: React runs the draw (an effect)
    // before a synchronous render returns.
    else if (v && drawn && 2 ** (v.zoom - drawn.zoom) > HELD_ZOOM_IN_LIMIT) flushSync(commit)
  }
  const streetScale = kind === 'street' && streetView != null && streetView.zoom >= STREET_SCALE_ZOOM
  // Star field for the globe's space backdrop: fixed relative positions generated
  // once (so they don't twinkle/jump on every redraw), scaled to the canvas at draw.
  const stars = useMemo(
    () =>
      Array.from({ length: 170 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 0.3 + Math.random() * 0.9,
        a: 0.18 + Math.random() * 0.6,
      })),
    [],
  )
  // Shaded-relief basemap image (loaded once, drawn behind the World view).
  const reliefRef = useRef<HTMLImageElement | null>(null)
  const [reliefReady, setReliefReady] = useState(false)
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      reliefRef.current = img
      setReliefReady(true)
    }
    img.src = reliefUrl
  }, [])
  // A finer Natural Earth scale arriving (basemap.ts fetches 1:50m and 1:10m the first time a
  // zoom wants them) redraws the base map from it.
  const [basemapRev, setBasemapRev] = useState(0)
  useEffect(() => onBasemapLoaded(() => setBasemapRev((n) => n + 1)), [])
  // Ticking clock for the greyline (it drifts ~0.25°/min; a 60 s tick is plenty).
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  // THE REPLAY (replay.ts): the last six hours of the sun, the night side and the flare, from the
  // GOES trace the fast lane already holds. Never saved; a remount is back at now. While it is on, the
  // flare is the analytic field from the replayed flux at the replayed sun (never NOAA's grid, which
  // is kept only for now), nothing breathes, and the replay bar heads the chip stack.
  const [replayMs, setReplayMs] = useState<number | null>(null)
  const replayWin = useMemo(() => replayWindow(flareNoaa?.series, nowMs), [flareNoaa, nowMs])
  // Held inside the window; with the trace gone mid-replay, inside the last six hours (the sky alone).
  const replayAt =
    replayMs == null ? null : clampReplay(replayMs, replayWin ?? { loMs: nowMs - REPLAY_SPAN_SECS * 1000, hiMs: nowMs })
  const replayX = useMemo(
    () => (replayAt == null ? null : replayFlux(flareNoaa?.series, replayAt, nowMs)),
    [replayAt, flareNoaa, nowMs],
  )
  // The sky's time: the replay's, else the hour the path-over-the-day strip is scrubbed to, else now
  // (terminator, sun and moon move together; on a scrubbed hour live layers such as the flare stay at
  // now, on a replay the flare is replayed too).
  const skyMs = replayAt ?? scrubMs ?? nowMs
  const skyScrubbed = replayAt != null || scrubMs != null
  // The flux the flare layer draws: the replayed reading (or none), else now's.
  const flareFlux = replayAt != null ? (replayX?.flux ?? null) : xrayEff
  // D-RAP flare state. The visualization gates at M1 (R1) — the SAME onset as
  // the flare insight and toast, so the map never announces a "blackout" the
  // rest of the app calls quiet. (C-class flux is routine background at solar
  // max, adds little beyond normal daytime D-layer absorption, and would keep
  // the pulse tick + fx canvas running near-continuously; below M1 only the
  // sun disc warms.) The footprint is NOAA's D-RAP grid while it is current,
  // else the analytic field from the GOES flux (flareNow.ts says which).
  const flareFoot = useMemo(
    () => (replayAt != null ? flareFootprint(replayAt, flareFlux, null) : flareFootprint(nowMs, xrayEff, noaaNow?.drap)),
    [replayAt, flareFlux, nowMs, xrayEff, noaaNow],
  )
  const flareHafNow = flareFoot?.hafSub ?? 0
  const flareActive = flareFoot != null
  const flareRings = useMemo(() => (flareFoot ? bandRings(flareFoot, replayAt ?? nowMs) : []), [flareFoot, replayAt, nowMs])
  // Ring labels only where there is room for them (md and up).
  const viewport = useViewportClass()
  const ringLabels = viewportAtLeast(viewport, 'md')
  const scrubHour = scrubMs != null ? new Date(scrubMs).getUTCHours() : null
  // Amateur satellites — polled only while the layer is on (subpoints move
  // ~4°/min; 30 s keeps dots honest without hammering the 10-min view cache).
  // Undefined until the station answers; null is its answer that it has none.
  const [nativeSats, setSats] = useState<SatView | null | undefined>(undefined)
  const sats=nativeSats
  // Satellite hitboxes, captured at draw time (positions interpolate every tick,
  // so hit-testing must read what was actually drawn, not recompute).
  const placedSatsRef = useRef<
    Array<{ name: string; norad?: number | null; x: number; y: number; chased: boolean }>
  >([])
  // Sat single-click navigation is DELAYED one double-click window: the first
  // click of a dbl-click-to-★ would otherwise unmount this map before the
  // second click could land (review catch — the gesture was unreachable).
  const satNavTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (satNavTimer.current != null) window.clearTimeout(satNavTimer.current)
    },
    [],
  )
  const satsOn = layers.sats.visible
  useEffect(() => {
    if (!satsOn) {
      setSats(undefined)
      return
    }
    let live = true
    const load = () =>
      getSatellites()
        .then((s) => live && setSats(s))
        .catch(() => {})
    load()
    const id = setInterval(load, 30_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [satsOn])
  const beamAz = useBeamHeading(layers.beam.visible && !embedded)
  // Birds the ★ filter hides when it hides EVERYTHING: stars exist but none
  // matched (a starred bird aged past the backend's 30-day element cutoff, or
  // left the group file). filterSatsToChased is honest about zero stars (shows
  // all), so without this count the map would render a silently blank sky with
  // no explanation anywhere. > 0 renders the hint below.
  const satAllHidden = useMemo(() => {
    if (embedded || !satsOn || !satFav || !sats || sats.birds.length === 0) return 0
    const keys = satChaseKeys()
    if (keys.names.size === 0) return 0 // zero stars: no ★ bird to miss, the workable birds show
    return filterSatsToChased(sats.birds, keys).length === 0 ? sats.birds.length : 0
    // satChaseRev: star toggles land in storage, not props — the rev is the rerender.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded, satsOn, satFav, sats, satChaseRev])
  // Embedded detail globe: swing the sphere to the focus bird's current subpoint
  // ONCE per focus change (a ref remembers which bird we centered on) so later
  // drag-to-spin isn't fought; re-centers only when embedded.focusSat changes.
  const focusSat = embedded?.focusSat
  const centeredSatRef = useRef<string | null>(null)
  useEffect(() => {
    if (!focusSat || !sats) return
    if (centeredSatRef.current === focusSat) return
    const bird = sats.birds.find((b) => b.name === focusSat)
    if (!bird) return
    centeredSatRef.current = focusSat
    setView((v) => ({ ...v, rotate: [-bird.lon, -bird.lat] }))
  }, [focusSat, sats])
  // The 1 s opening/flare-pulse tick — only while something animated is actually
  // visible (an idle map never redraws for an animation nobody can see). The
  // satellite layer joins it: the icons interpolate along their tracks, so a
  // 1 s tick is what makes the birds visibly MOVE between the 30 s polls.
  const heatPulsing = layers.heat.visible && hasOpening
  const openingsPulsing = layers.openings.visible && hasOpening
  const flareShown = layers.flare.visible && flareActive
  // A GOES sample older than XRAY_LIVE_SECS freezes the footprint: still drawn, no longer breathing,
  // and the chip says how old it is.
  const xrayLive = noaaNow == null || nowMs / 1000 - noaaNow.xrayAt < XRAY_LIVE_SECS
  const flarePulsing = flareShown && xrayLive && replayAt == null
  const satsMoving = layers.sats.visible && sats != null && sats.birds.length > 0
  useEffect(() => {
    if (!heatPulsing && !openingsPulsing && !flarePulsing && !satsMoving) return
    const id = setInterval(() => {
      // No redraws for a hidden tab (the fx rAF has the same guard).
      if (!document.hidden) setPulseTick((t) => t + 1)
    }, 1_000)
    return () => clearInterval(id)
  }, [heatPulsing, openingsPulsing, flarePulsing, satsMoving])
  // A canvas the browser emptied (its graphics were reset, or the window was hidden for long) is painted again at once:
  // nothing else would, on a map whose stations have not changed.
  const [canvasRev, setCanvasRev] = useState(0)
  useEffect(() => {
    const again = () => {
      if (!document.hidden) setCanvasRev((n) => n + 1)
    }
    const canvas = canvasRef.current
    canvas?.addEventListener('contextrestored', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      canvas?.removeEventListener('contextrestored', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [])
  const aprsRedraw = aprsRedrawMs(layers.aprs.visible, aprs?.length ?? 0)
  useEffect(() => {
    if (aprsRedraw == null) return
    const id = setInterval(() => {
      // Nothing for a hidden tab, like every other tick here. A tick only looks at the ages: the map is painted
      // when they have moved on (`aprsAges`).
      if (!document.hidden) setAprsTick((t) => t + 1)
    }, aprsRedraw)
    return () => clearInterval(id)
  }, [aprsRedraw])
  // The APRS map's layer picks, per window — its own record, never the Connect map's.
  useEffect(() => {
    if (!embedded?.aprs) return
    const own: Record<string, boolean> = {}
    for (const k of APRS_LAYER_CHOICES) own[k] = picks[k].visible
    surfaceSet(APRS_LAYERS_KEY, JSON.stringify(own))
  }, [picks, embedded?.aprs])
  // Persist this intent's setup whenever any of it changes — a projection pick, a layer toggle or
  // opacity nudge, the colour mode, a Reset, or a preset applied on first use — so the next visit,
  // window and launch restore it. Writing on mount is what makes a preset a FIRST-use default: the
  // intent has a record from then on. (On a `dedicatedIntent` surface that record is this surface's
  // own, so its preset forces exactly once.) The embedded maps are exempt, as above.
  useEffect(() => {
    if (embedded || !setupIntent) return
    // A host-controlled projection is the host's to store (see the `projection` prop).
    saveIntentSetup(
      setupIntent,
      projection === undefined ? { map: kind, layers: picks, colorBy } : { layers: picks, colorBy },
      dedicatedIntent,
    )
  }, [kind, picks, colorBy, setupIntent, embedded, dedicatedIntent, projection])

  // Tell the host, including on mount so a surface restored as full-screen opens with the
  // host's chrome already gone rather than flashing it away a frame later.
  useEffect(() => {
    onFullChange?.(full)
  }, [full, onFullChange])
  // The pop-out's window follows the same flag. It starts off there (above): a pop-out closed
  // in full screen reopens at its last normal size, which the shell kept for it, never
  // monitor-sized. A refusal leaves the in-window mode working and says so.
  useEffect(() => {
    if (!fullScreenWindow) return
    void withErrorToast(() => setWindowFullscreen(full), t('map.full.screen.failed'))
  }, [full, fullScreenWindow])

  // ESCAPE LEAVES. A full-screen map on a second monitor with only a mouse way out is a
  // trap — the toolbar button stays on screen, but the keyboard has to work too. Listener
  // mounted only while full, and it yields to anything that already answered the key (a
  // dialog, a menu): Escape must close that first, not tear the window's chrome down.
  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setFullScreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full]) // eslint-disable-line react-hooks/exhaustive-deps

  // The operator's real QTH — drives the "you are here" marker, and normally the
  // projection centre too.
  const myQth = useMemo(() => gridOnEarth(myGrid), [myGrid])
  // Projection centre. Identical to `myQth` everywhere except the APRS map, which
  // borrows the middle of the heard traffic when no grid is configured — without a
  // centre the draw below bails out entirely and the section shows a blank box.
  // The borrowed centre is held once it is taken (Centre and Local take it again): the middle of the traffic moves with
  // every station that is heard, and the map must not.
  const borrowed = useRef<LatLon | null>(null)
  const [borrowRev, setBorrowRev] = useState(0)
  const me = useMemo(() => {
    if (myQth || !embedded?.aprs) return myQth
    borrowed.current ??= aprsMapCenter(null, aprs ?? [])
    return borrowed.current
  }, [embedded?.aprs, myQth, aprs, borrowRev]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Take it again, and answer the centre from here on: `me` is still the old one until the next render. */
  const borrowAgain = () => {
    if (myQth) return myQth
    borrowed.current = aprsMapCenter(null, aprs ?? [])
    setBorrowRev((n) => n + 1)
    return borrowed.current
  }
  /** The station in words: "KD9TAW · EN52", or the grid alone. */
  const myStation = myCall.trim() ? `${myCall.trim()} · ${myGrid}` : myGrid
  // Never draw "you are here" at a borrowed centre — that would invent a QTH.
  const showQth = myQth != null
  // THE APRS MAP'S FOCUS: the followed station's position while one is followed, else the centre
  // above. Every other map's focus is its centre. Keyed by value, so a poll that hands over the
  // same position does not re-centre a picture the operator has just dragged.
  const followAt = useMemo(() => {
    if (!embedded?.aprs || !aprsFollow) return null
    const st = aprs?.find((a) => a.call === aprsFollow)
    return st && st.lat != null && st.lon != null ? { lat: st.lat, lon: st.lon } : null
  }, [embedded?.aprs, aprsFollow, aprs])
  const followKey = followAt ? `${followAt.lat},${followAt.lon}` : ''
  const focusLL = followAt ?? me
  // Follow: each new position of the followed station re-centres the map on it, at the zoom the
  // operator chose (on Street, MapLibre's camera moves; it owns that view).
  useEffect(() => {
    if (!followAt) return
    aprsFitted.current = true
    setView((v) => ({ ...v, rotate: null, panX: 0, panY: 0 }))
    if (kind === 'street') streetRef.current?.centreOn(followAt.lon, followAt.lat)
  }, [followKey, kind]) // eslint-disable-line react-hooks/exhaustive-deps
  /** The APRS toolbar's Centre button: back to the operator's station (or the middle of the heard
   *  traffic without a grid), at the same zoom, ending any follow. */
  const centreOnMe = () => {
    onAprsCentre?.()
    aprsFitted.current = true
    const at = borrowAgain()
    setView((v) => ({ ...v, rotate: null, panX: 0, panY: 0 }))
    if (kind === 'street' && at) streetRef.current?.centreOn(at.lon, at.lat)
  }
  /** The projection every overlay is placed, drawn and hit-tested through: the 2-D map's own, or on
   *  Street the Mercator locked to MapLibre's camera, which is null until the street map has said
   *  where it is. */
  const projectionFor = (w: number, h: number): GeoProjection | null =>
    kind === 'street'
      ? streetView && streetProjection(streetView, w, h)
      : me &&
        makeProjection(
          kind,
          me,
          w,
          h,
          embedded?.aprs && focusLL ? viewCentredOn(kind, me, focusLL, w, h, view) : view,
        )
  // Street opens on the station (the APRS map with no grid: on what it hears) when the pack holds it, else on the
  // pack's own centre.
  const openAt = embedded?.aprs ? me : myQth
  const streetOpenAt: [number, number] | undefined =
    streetPack && openAt && packCovers(streetPack, openAt.lat, openAt.lon) ? [openAt.lon, openAt.lat] : undefined

  // THE APRS MAP'S REACH. It opens fitted to the stations heard, once: when there are any, and only while the operator
  // has not moved the view (`aprsFitted`). A station heard after that never moves it; Local fits it again, and Region
  // is the wide view. The reach carries over from one projection to the next, on the same middle as before.
  const aprsFitted = useRef(false)
  const aprsReach = useRef<number | null>(null)
  // THE SIZE A REACH IS WORKED OUT FROM: the last one with both sides over 0, null until there is one. A small window's
  // toolbar can leave the map a width and no height, and a zoom worked out from that is no number, which the view would
  // keep. Pulled flat, the map keeps its view, and its buttons go on counting from the size it had.
  const hasSize = size.w > 0 && size.h > 0
  const lastSize = useRef<typeof size | null>(null)
  if (hasSize) lastSize.current = size
  // In and out of full screen, a divider, the window: the Flat and Beam maps keep what is in their middle.
  const viewSize = useRef<typeof size | null>(null)
  useLayoutEffect(() => {
    const was = viewSize.current
    if (!hasSize) return
    viewSize.current = size
    if (was && !embedded?.aprs) setView((v) => resizedView(kind, v, was, size))
  }, [size]) // eslint-disable-line react-hooks/exhaustive-deps
  const sized = lastSize.current
  // The packet map goes in to `CLOSEST_KM` on every projection, near enough to part the stations of one town.
  const maxZoom = embedded?.aprs && kind !== 'street' && sized ? zoomForReach(kind, me ?? { lat: 0, lon: 0 }, CLOSEST_KM, sized.w, sized.h, 1) : MAX_ZOOM
  const heardReach = (c = me) => (c ? aprsReachKm(c, aprs ?? []) : null)
  /** The reach to open at. One the internet reports from beyond the wide view does not set it: the first near ones do. */
  const openReach = () => {
    const km = heardReach()
    return km != null && km > REGION_KM && !aprs?.some((a) => a.sourceKind !== 'inet' && a.lat != null) ? null : km
  }
  /** Show `km` round the middle: `share` of the way to the nearer edge. */
  const reachTo = (km: number, share?: number, c = me) => {
    if (!c || !sized) return
    if (kind === 'street') {
      streetRef.current?.moveTo(c.lon, c.lat, streetZoomForReach(c.lat, km, sized.w, sized.h, share))
      return
    }
    const closest = zoomForReach(kind, c, CLOSEST_KM, sized.w, sized.h, 1)
    const zoom = Math.max(MIN_ZOOM, Math.min(closest, zoomForReach(kind, c, km, sized.w, sized.h, share)))
    setView({ zoom, rotate: null, panX: 0, panY: 0 })
  }
  const streetOpenZoom =
    embedded?.aprs && streetOpenAt && sized
      ? streetZoomForReach(streetOpenAt[1], openReach() ?? 80, sized.w, sized.h)
      : undefined
  const lastKind = useRef(kind)
  // A layout effect: the map is never painted at one reach and then at another.
  useLayoutEffect(() => {
    if (!embedded?.aprs || !me || !sized) return
    const switched = lastKind.current !== kind
    lastKind.current = kind
    if (aprsFitted.current) {
      if (switched && kind !== 'street' && aprsReach.current != null) reachTo(aprsReach.current, 1)
      return
    }
    const km = openReach()
    if (kind === 'street') {
      // It opens at its own reach (`streetOpenZoom`); this is for stations heard once it is on screen.
      if (km == null || !streetView || !streetOpenAt) return
      aprsFitted.current = true
      if (Math.abs(streetView.zoom - (streetOpenZoom ?? streetView.zoom)) > 0.05) reachTo(km)
      return
    }
    if (km != null) aprsFitted.current = true
    reachTo(km ?? REGION_KM, km == null ? 1 : undefined)
  }, [embedded?.aprs, kind, me, size, aprs, streetView]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (embedded?.aprs && me && kind !== 'street' && sized)
      aprsReach.current = Math.min(sized.w, sized.h) / 2 / pxPerKm(kind, me, view.zoom, sized.w, sized.h)
  }, [embedded?.aprs, me, kind, size, view.zoom])
  const goLocal = () => {
    onAprsCentre?.()
    aprsFitted.current = true
    const c = borrowAgain()
    reachTo(heardReach(c) ?? 80, undefined, c)
  }
  const goRegion = () => {
    onAprsCentre?.()
    aprsFitted.current = true
    reachTo(REGION_KM, 1)
  }
  // Wheel-zoom — a NON-passive native listener so we can preventDefault (React's
  // onWheel is passive). Re-attaches once the canvas mounts (keyed on `me`).
  // On the World and Beam maps it zooms at the pointer; the Globe, and a map that follows a station, about the middle.
  const atPointer = (kind === 'world' || kind === 'aeqd') && !followAt
  /** `v` at `zoom`, for the wheel and the + and − buttons alike. The APRS map keeps no whole Earth in its window. */
  const zoomed = (v: MapView3, zoom: number, at: [number, number]): MapView3 =>
    !atPointer ? { ...v, zoom } : embedded?.aprs ? zoomAt(v, zoom, at, size.w, size.h) : heldZoom(kind, v, zoom, at, size.w, size.h)
  const zoomBy = (factor: number) =>
    setView((v) => zoomed(v, Math.max(MIN_ZOOM, Math.min(kind === 'globe' ? 10 : maxZoom, v.zoom * factor)), [size.w / 2, size.h / 2]))
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.deltaY === 0) return // a touchpad's swipe to the side
      aprsFitted.current = true
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      const at = canvasXY(e)
      setView((v) => zoomed(v, Math.max(MIN_ZOOM, Math.min(maxZoom, v.zoom * factor)), at))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [me, maxZoom, atPointer, size]) // eslint-disable-line react-hooks/exhaustive-deps
  const dxCards: WorkableCard[] = useMemo(() => {
    const seen = new Set<string>()
    return (prop?.dxpeditions.workableNow ?? []).filter((c) => {
      if (seen.has(c.call)) return false
      seen.add(c.call)
      return true
    })
  }, [prop])
  // THE STATION THIS MAP FOLLOWS (features/mapStation): the contact, the selection or the Logbook's row, whichever
  // was turned to last. An embedded map follows nobody.
  const station = useMapStation(myQth, selectedCall, stations, prop, !embedded)
  // The path outlook is the selection's: a line to anyone else is drawn without its inks.
  const stationOutlook = station?.isSelection ? outlook : null
  // Persistent bearing+distance to that station, short- and long-path.
  // (Bearings are TRUE north — the rotator/beam convention. Magnetic needs a WMM
  // model; that's a later add.) Long path = the same great circle the other way:
  // reverse bearing, ~40 075 km − short-path.
  const EARTH_CIRC_KM = 40_075
  const pathInfo = useMemo(() => {
    const sll = station?.ll
    if (!me || !sll) return null
    const spKm = haversineKm(me, sll)
    const spBrg = bearingDeg(me, sll)
    // The km unrounded: the figure rounds once, into the operator's units.
    return {
      sp: { brg: Math.round(spBrg), km: spKm },
      lp: { brg: Math.round((spBrg + 180) % 360), km: EARTH_CIRC_KM - spKm },
    }
  }, [me, station])

  // The model's route for that station (features/pathRoute): the LP button is lit when
  // it favours the long path now. Advice only — this card never turns a rotator.
  const lpSuggested = useMemo(() => {
    const sll = station?.ll
    return me != null && sll != null && ribbonFor(me, sll, stationOutlook, focusBand).favoured === 'long'
  }, [me, station, stationOutlook, focusBand])

  // With no station location the canvas is absent, not merely hidden. Attach
  // when it appears, and attach again after unavailable station data recovers.
  const mapReady = me != null
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [mapReady])

  // ⭐ DEVICE PIXELS PER LAYOUT PIXEL (= UI zoom × devicePixelRatio) — the number the canvas
  // backing store must be sized by, and the reason the map used to look soft.
  //
  // `size` above is LAYOUT px (`clientWidth`, which CSS `zoom` does not scale). The app
  // magnifies everything with `.app { zoom: var(--ui-zoom) }`, so the canvas actually paints
  // into `layout × zoom × dpr` device pixels — and sizing the bitmap `layout × dpr` (what this
  // file did) left the compositor to UPSCALE it at every UI scale above 100%. That is the blur
  // an operator sees on a big screen, where scaling the UI up for distance reading is exactly
  // what you do. `devicePixelRatio` cannot see zoom; only `devicePixelContentBoxSize` can.
  //
  // Same fix, same reason as Waterfall.tsx:441 — which also had to derive "device px per CSS
  // px" from it rather than from `dpr`.
  //
  // A SEPARATE observer from the one above deliberately: `size` stays the wrap's layout box
  // (it is the projection space, and every hit test compares against it), and this measures
  // only the ratio. The two boxes are geometrically identical (the canvas is `inset: 0` on the
  // wrap), so `round(size.w * devScale)` is the device box even if the two fire a frame apart.
  const [devScale, setDevScale] = useState(() =>
    typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
  )
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const apply = (entry?: ResizeObserverEntry) => {
      const dev = entry?.devicePixelContentBoxSize?.[0]
      const css = entry?.contentBoxSize?.[0]
      let s = window.devicePixelRatio || 1
      if (dev && css && css.inlineSize > 0) s = dev.inlineSize / css.inlineSize
      else if (dev && el.clientWidth > 0) s = dev.inlineSize / el.clientWidth
      if (!Number.isFinite(s) || s <= 0) s = 1
      // Only a REAL change: this state is a draw dependency, and a float that jitters in the
      // last bits would repaint the whole map on every resize tick.
      setDevScale((prev) => (Math.abs(prev - s) < 1e-3 ? prev : s))
    }
    const ro = new ResizeObserver((entries) => apply(entries[0]))
    try {
      // The only box that reports post-zoom device pixels; older engines reject the option.
      ro.observe(el, { box: 'device-pixel-content-box' })
    } catch {
      ro.observe(el)
    }
    apply()
    return () => ro.disconnect()
  }, [])

  /** One scale factor for every marker + marker label — see `markerScaleFor`. */
  const markerScale = useMemo(() => markerScaleFor(size.w, size.h), [size.w, size.h])

  // What the callsign tag is placed by (features/ownStationTag): the panels over the map, the text size, and where
  // it stood last time.
  const panels = useMapPanels(wrapRef, mapReady, size)
  const textScale = useRootFontPx() / 16
  const tagSpotRef = useRef<TagSpot | null>(null)
  // THE APRS MAP'S MARKS: where each station stands on the canvas, and which of them are one counted circle
  // (features/aprsMapView). Worked out when a station, the view or the selection changes, not on every paint: the
  // draw, the hit test and the circles' buttons all read this one answer.
  const aprsSymbolsOn = kind === 'street' || showSymbolAt(view.zoom)
  // `lists`: the circles whose stations no zoom can part, so a press lists them.
  const aprsMarks = useMemo((): { stations: PlacedStation[]; groups: MarkGroup[]; lists: Set<string>; perKm: number } => {
    const proj = hasSize && (layers.aprs.visible || embedded?.aprs) ? projectionFor(size.w, size.h) : null
    if (!proj) return { stations: [], groups: [], lists: new Set(), perKm: 0 }
    const isSel = (a: AprsStation) => a.call.toUpperCase() === selectedAprs?.toUpperCase()
    const placed: PlacedStation[] = []
    for (const a of layers.aprs.visible ? (aprs ?? []) : []) {
      const p = a.lat == null || a.lon == null ? null : placePoint(kind, proj, { lat: a.lat, lon: a.lon })
      if (p) placed.push({ a, x: p[0], y: p[1], r: stationR(a, isSel(a), aprsSymbolsOn, markerScale) })
    }
    const mine = myQth && placePoint(kind, proj, myQth)
    const { groups, loose } = groupMarks(
      placed
        .slice()
        .sort((p, q) => p.a.firstHeardUnix - q.a.firstHeardUnix || (p.a.call < q.a.call ? -1 : 1))
        .map((p) => ({ key: p.a.call, x: p.x, y: p.y, r: p.r + stationRim(p.a, isSel(p.a), markerScale), may: mayGroup(p.a, selectedAprs ?? null, myCall) })),
      { near: 23 * markerScale, s: markerScale, map: size, fixed: mine ? [{ x: mine[0], y: mine[1], r: 11 * markerScale }] : [] },
    )
    const spot = new Map(placed.map((p) => [p.a.call, p]))
    const most = kind === 'street' ? 2 ** (STREET_MAX_ZOOM - (streetView?.zoom ?? STREET_MAX_ZOOM)) : maxZoom / view.zoom
    return {
      groups,
      lists: new Set(groups.filter((g) => !canPart(g.keys.map((k) => spot.get(k)!), most, 23 * markerScale)).map((g) => g.id)),
      // The internet's under the radio's, the newest on top, the picked one over all.
      stations: placed
        .filter((p) => loose.has(p.a.call))
        .sort((p, q) => {
          const over = (x: PlacedStation) => (isSel(x.a) ? 2 : x.a.sourceKind !== 'inet' ? 1 : 0)
          return over(p) - over(q) || p.a.lastHeardUnix - q.a.lastHeardUnix
        }),
      // The street map is a Mercator: its scale at the middle of the view, not at the equator.
      perKm: (proj.scale() / 6371) * (kind === 'street' ? 1 / Math.cos(((streetView?.center[1] ?? 0) * Math.PI) / 180) : 1),
    }
  }, [embedded?.aprs, layers.aprs.visible, aprs, selectedAprs, myQth, myCall, kind, me, focusLL, view, streetView, size, markerScale, aprsSymbolsOn]) // eslint-disable-line react-hooks/exhaustive-deps
  // The ages are read on a quarter-minute, so a busy net is painted at most that often for them.
  const aprsNow = Math.floor((aprsNowSec ?? Date.now() / 1000) / 15) * 15
  // The picked station's words hold ages too: painted again when they change.
  const aprsPicked = selectedAprs ? aprs?.find((a) => a.call.toUpperCase() === selectedAprs.toUpperCase()) : undefined
  const aprsAges = layers.aprs.visible && aprs ? aprsAgeKey(aprs, aprsNow, aprsFadeAfterMin, aprsTtlMin) + (aprsPicked ? wayWords(aprsPicked, aprsNow) : '') : ''
  const aprsRings = useMemo(
    () => (embedded?.aprs && myQth && aprsMarks.perKm > 0 ? ringsFor(aprsMarks.perKm, 62 * markerScale, Math.hypot(size.w, size.h), units) : []),
    [embedded?.aprs, myQth, aprsMarks.perKm, markerScale, size, units],
  )
  const scaleMax = Math.round(Math.min(120 * markerScale, size.w * 0.3))
  const aprsScale = embedded?.aprs && aprsMarks.perKm > 0 ? scaleBar(aprsMarks.perKm, scaleMax, units) : null
  // A circle pressed whose stations no zoom can part: they are listed.
  const [aprsListed, setAprsListed] = useState<readonly string[] | null>(null)
  const listedCalls = aprsListed?.filter((call) => aprs?.some((a) => a.call === call)) ?? []
  /** A press on a counted circle: zoom in until its stations fill the map, or list them where no zoom parts them. */
  const pressGroup = (id: string) => {
    const g = aprsMarks.groups.find((q) => q.id === id)
    const proj = projectionFor(size.w, size.h)
    if (!g || !proj || !me) return
    const inIt = new Set(g.keys)
    const pts = (aprs ?? []).flatMap((a) => {
      const p = inIt.has(a.call) && a.lat != null && a.lon != null ? placePoint(kind, proj, { lat: a.lat, lon: a.lon }) : null
      return p ? [{ x: p[0], y: p[1] }] : []
    })
    if (pts.length === 0) return
    if (aprsMarks.lists.has(id)) {
      setAprsListed(g.keys)
      return
    }
    const most = kind === 'street' ? 2 ** (STREET_MAX_ZOOM - (streetView?.zoom ?? STREET_MAX_ZOOM)) : maxZoom / view.zoom
    const [x0, x1] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))]
    const [y0, y1] = [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))]
    const mid = proj.invert?.([(x0 + x1) / 2, (y0 + y1) / 2])
    if (!mid) return
    const fit = Math.min((0.7 * size.w) / Math.max(1, x1 - x0), (0.7 * size.h) / Math.max(1, y1 - y0))
    const more = Math.min(most, Math.max(1.5, fit))
    onAprsCentre?.()
    aprsFitted.current = true
    if (kind === 'street') {
      streetRef.current?.moveTo(mid[0], mid[1], (streetView?.zoom ?? 0) + Math.log2(more))
      return
    }
    const zoom = view.zoom * more
    if (kind === 'globe') {
      setView({ zoom, rotate: [-mid[0], -mid[1]], panX: 0, panY: 0 })
      return
    }
    const p = makeProjection(kind, me, size.w, size.h, { zoom, rotate: null, panX: 0, panY: 0 })([mid[0], mid[1]])
    if (p) setView({ zoom, rotate: null, panX: size.w / 2 - p[0], panY: size.h / 2 - p[1] })
  }

  // Project all stations once per draw input (also used for hit-testing), in the order they are drawn: every station of a
  // grid square stands on its middle, so the strongest need comes last, on top, and the hit test takes the last one too.
  const placed = useMemo(() => {
    const proj = size.w === 0 ? null : projectionFor(size.w, size.h)
    if (!proj) return [] as Array<{ s: Station; ll: LatLon; xy: [number, number] }>
    const out: Array<{ s: Station; ll: LatLon; xy: [number, number] }> = []
    for (const s of stations) {
      if (!s.grid) continue
      const ll = gridToLatLon(s.grid)
      if (!ll) continue
      const xy = placePoint(kind, proj, ll)
      if (xy) out.push({ s, ll, xy })
    }
    const rank = ({ s }: { s: Station }) => markRank(needByCall.get(s.call.toUpperCase()), s.worked)
    return out.sort((a, b) => rank(b) - rank(a))
  }, [me, kind, size, stations, view, streetView, needByCall])
  // Whether ANY decoded station has a location: the empty-map hint's question, which is not whether
  // one is on screen — on the Globe the stations behind the planet are not.
  const anyLocated = useMemo(() => stations.some((s) => !!s.grid && gridToLatLon(s.grid) != null), [stations])

  // Project the live cluster/RBN/PSKR spots the same way — RETAINED (not just drawn)
  // so they participate in hover tooltips + click/double-click-to-work. Previously
  // these were positioned only inside the draw pass: visible but dead pixels.
  const placedSpots = useMemo(() => {
    const proj = size.w === 0 || !prop?.spots ? null : projectionFor(size.w, size.h)
    if (!proj || !prop?.spots) {
      return [] as Array<{ sp: MapSpot; xy: [number, number] }>
    }
    const out: Array<{ sp: MapSpot; xy: [number, number] }> = []
    for (const sp of prop.spots) {
      const xy = placePoint(kind, proj, { lat: sp.lat, lon: sp.lon })
      if (xy) out.push({ sp, xy })
    }
    return out
    // Depend on the spots array, not the whole snapshot — a poll that only moved
    // space-weather numbers must not reproject hundreds of points.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, kind, size, prop?.spots, view, streetView])

  // TX/RX path lines. WHICH stations earn one — and the recency gate, cap and fade that
  // keep a fan from becoming a spider's web — live in `features/mapPaths`, shared with the
  // 3-D globe so the two surfaces cannot drift. Nothing is projected here: the draw pass
  // hands each pair to `geoPath`, which resamples the geodesic for whichever projection is
  // live, so one call covers globe, AEQD and world alike.
  const txLines = useMemo(
    () => (layers.txPaths.visible ? txPaths(prop?.spots ?? []) : []),
    [layers.txPaths.visible, prop?.spots],
  )
  // A call heard BOTH ways keeps only its green TX line (`exclude`) — two dotted strokes
  // over identical geometry read as a rendering artifact.
  const rxLines = useMemo(
    () => (layers.rxPaths.visible ? rxPaths(stations, txLines) : []),
    [layers.rxPaths.visible, stations, txLines],
  )

  // Project the DXpedition markers (bearing+distance placement) the same way —
  // retained for hover/click/work; previously glyphs with no hit-target.
  const placedDxped = useMemo(() => {
    const proj = size.w === 0 ? null : projectionFor(size.w, size.h)
    if (!me || !proj) return [] as Array<{ card: WorkableCard; xy: [number, number] }>
    const out: Array<{ card: WorkableCard; xy: [number, number] }> = []
    for (const card of dxCards) {
      const xy = placePoint(kind, proj, destinationPoint(me, card.bearingDeg, card.distanceKm))
      if (xy) out.push({ card, xy })
    }
    return out
  }, [me, kind, size, view, dxCards, streetView])

  // Parks on the air — fetched only while the layer is on, the same politeness rule
  // the aurora and PCA layers follow. An operator who never turns this on never
  // touches the POTA feed, and the backend serves from a shared cache with its own
  // TTL, so this poll and the POTA/SOTA board's refresh together still cost one
  // request per TTL rather than two.
  const [otaFetched, setOtaFetched] = useState<OtaMapSpot[]>([])
  const [otaKnown, setOtaKnown] = useState(false)
  const otaOn = layers.ota.visible
  useEffect(() => {
    if (!otaOn) {
      setOtaFetched([])
      setOtaKnown(false)
      return
    }
    let live = true
    const load = () =>
      getOtaMapSpots()
        .then((v) => {
          if (!live) return
          setOtaFetched(v)
          setOtaKnown(true)
        })
        .catch(() => {})
    load()
    const id = setInterval(load, 120_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [otaOn])
  // An explicit `ota` prop wins when a host supplies one (the APRS layer's shape);
  // otherwise the layer feeds itself.
  const otaSpots = ota ?? otaFetched

  // REACH FROM HERE (features/conditions/reach): the rings round the operator's own grid, never a borrowed
  // centre, from the same sounders as the MUF layers; the focused band's alone while one is focused. A park
  // board (POTA/SOTA, Rove) rings the bands its activators are on, then 40 m and 20 m; the others the highest.
  const reachLines = useMemo(() => {
    if (!myQth) return []
    // A band the band advice calls closed has no ring, as it has no bar in the Reach by band box.
    const wanted = intent === 'pota' ? parkBands(otaSpots) : undefined
    return ringsToDraw(reachFrom(muf ?? [], myQth.lat, myQth.lon), focusBand, 3, closedByModel(prop), wanted).map((r) => ({ band: r.band, ...ringLines(r, myQth.lat, myQth.lon) }))
  }, [muf, myQth, focusBand, prop, intent, otaSpots])

  // Your own parks on the same layer: the running activation's, and the ones you have activated,
  // from the log and the park directory — never the network. Read with the spots.
  const [myParks, setMyParks] = useState<MyPark[]>([])
  useEffect(() => {
    if (!otaOn) {
      setMyParks([])
      return
    }
    let live = true
    const load = () =>
      getPotaActivator()
        .then((v) => live && setMyParks(v.parks))
        .catch(() => {})
    load()
    const id = setInterval(load, 120_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [otaOn])
  const placedMyParks = useMemo(() => {
    const proj = size.w === 0 ? null : projectionFor(size.w, size.h)
    if (!proj) return [] as Array<{ park: MyPark; xy: [number, number] }>
    const out: Array<{ park: MyPark; xy: [number, number] }> = []
    for (const park of myParks) {
      const xy = placePoint(kind, proj, { lat: park.lat, lon: park.lon })
      if (xy) out.push({ park, xy })
    }
    // The park you are activating draws last, on top.
    return out.sort((a, b) => Number(a.park.activating) - Number(b.park.activating))
  }, [me, kind, size, view, myParks, streetView])

  // Parks on the air, projected from the feed's own coordinates (a POTA row carries
  // latitude/longitude, so the marker is the park rather than the 4 km square a grid
  // would round it into).
  const placedOta = useMemo(() => {
    const proj = size.w === 0 ? null : projectionFor(size.w, size.h)
    if (!proj) return [] as Array<{ sp: OtaMapSpot; xy: [number, number] }>
    const out: Array<{ sp: OtaMapSpot; xy: [number, number] }> = []
    for (const sp of otaSpots) {
      const xy = placePoint(kind, proj, { lat: sp.lat, lon: sp.lon })
      if (xy) out.push({ sp, xy })
    }
    return out
  }, [me, kind, size, view, otaSpots, streetView])

  // Aurora oval — fetched only while the layer is on (polite; OVATION updates
  // ~30–45 min, so a 10-min refresh is ample). Cleared when the layer is off.
  const [nativeAuroraPts, setAuroraPts] = useState<AuroraPoint[]>([])
  const auroraPts=nativeAuroraPts
  // OVATION is a FORECAST: the time it is for (and when its input was observed) label the layer row.
  const [auroraTimes, setAuroraTimes] = useState<{ forecastAt: number | null; observedAt: number | null } | null>(null)
  const [auroraOval, setAuroraOval] = useState<AuroraOval | null>(null)
  // THE STORM TURNS THE AURORA LAYER ON (capsNow `auroraStorm`: Kp ≥ 5 now, or a NOAA G watch in
  // force) and off again after. Never saved: the operator's own choice is `layers.aurora`, and an
  // explicit off during the storm sticks until it is over. Both feeds are ones this window already
  // polls (App's storm and watch toasts; the arrival chip).
  const kpFc = useFeed(KP_FORECAST).value ?? null
  const arrival = useFeed(ARRIVAL_OUTLOOK).value ?? null
  // The Kp to warn on: the higher of NOAA's recent measurement and the usable estimate (capsNow `kpAlert`).
  const kn = useMemo(() => kpAlert(prop?.spaceWx, kpFc, nowMs), [prop, kpFc, nowMs])
  const storm = auroraStorm(kn, arrival)
  // The storm's untick is ONE for the window (capsNow `useAuroraDismissal`): it holds across every
  // map surface and a remount, and clears when the storm ends: here only when this map SEES it end
  // (on, then off — a map mounting before its data has arrived sees "no storm" for a moment, and that
  // must not throw the untick away), and in App's poll whether or not a map is on screen.
  const auroraDismissed = useAuroraDismissal()
  const stormSeen = useRef(storm)
  useEffect(() => {
    if (stormSeen.current && !storm) setAuroraDismissal(false)
    stormSeen.current = storm
  }, [storm])
  // Never on an embedded map (#496): the sat globe and the APRS map are a clean planet (EMBED_LAYERS),
  // and in a storm watch the auto-on aurora covered the satellite's track.
  const auroraAuto = !embedded && storm && !auroraDismissed && !layers.aurora.visible
  const auroraOn = layers.aurora.visible || auroraAuto
  // What is drawn: OVATION while current, else nothing at all (capsNow `auroraPicture`).
  const auroraPic = useMemo(() => (auroraOn ? auroraPicture(auroraOval, nowMs) : null), [auroraOn, auroraOval, nowMs])
  const stormG = stormLevels(kn, arrival).kp
  // THE AURORA'S LIGHT, worked out when NOAA's grid, the storm or the map's ground changes, and only while OVATION is the
  // picture: a stale or missing oval draws nothing at all.
  const auroraLit = useMemo(
    () => (auroraPic?.mode === 'ovation' && auroraPts.length > 0 ? auroraLight(auroraPts, stormG, lightMap) : null),
    [auroraPic?.mode, auroraPts, stormG, lightMap],
  )
  useEffect(() => {
    if (!auroraOn) {
      setAuroraPts([])
      setAuroraTimes(null)
      setAuroraOval(null)
      return
    }
    let live = true
    const load = () =>
      getAurora()
        .then((o) => {
          if (!live) return
          setAuroraPts(o?.points ?? [])
          setAuroraTimes(o ? { forecastAt: o.forecastAt, observedAt: o.observedAt } : null)
          setAuroraOval(o ?? null)
        })
        .catch(() => {})
    load()
    const id = setInterval(load, 600_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [auroraOn])

  // Proton polar-cap absorption — fetched only while the layer is on (the
  // backend caches the GOES feed 5 min; a matching poll is ample). Null =
  // no proton data (offline); empty points = quiet sky. Both draw nothing.
  // Undefined until the station answers; null is its answer that it has none.
  const [nativePca, setPca] = useState<PcaView | null | undefined>(undefined)
  const pca=nativePca
  const pcaOn = layers.pca.visible
  // NOAA's D-RAP grid is the cap while it is current, else the model (capsNow `capPicture`); never
  // beside the simulated Preview flux (`noaaNow` is null then).
  // The cap goes at the moment its event stops being held (the shack's `protonEventUntil`), not at
  // the next 60 s tick: one timer wakes the clock then (capsNow `useWakeAt`).
  useWakeAt(heldUntil(pca), setNowMs)
  // NOAA's active regions (sunRegions.ts): polled only while this map shows the sun or the flare,
  // drawn only while the shack holds the list, and dropped at its own `until` with no poll needed.
  const solarRegions = useFeed(SOLAR_REGIONS, !embedded && (layers.sunMoon.visible || layers.flare.visible)).value ?? null
  useWakeAt(regionsUntil(solarRegions), setNowMs)
  const capPic = useMemo(
    () => (pcaOn ? capPicture(pca, noaaNow?.drap, noaaNow ? xrayLong ?? null : null, nowMs) : null),
    [pcaOn, pca, noaaNow, xrayLong, nowMs],
  )
  const capPoints = capPic?.points
  const capLit = useMemo(() => (capPoints && capPoints.length > 0 ? capLight(capPoints) : null), [capPoints])
  const pcaChip = pcaOn && capShown(pca, capPic)
  useEffect(() => {
    if (!pcaOn) {
      setPca(undefined)
      return
    }
    let live = true
    const load = () =>
      getPca()
        .then((p) => live && setPca(p))
        .catch(() => {})
    load()
    const id = setInterval(load, 300_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [pcaOn])

  // Magnetic declination at the QTH (WMM2025) — quasi-static, fetched once;
  // lets hover bearings show the compass heading beside true.
  const [nativeDeclination, setDeclination] = useState<number | null>(null)
  const declination=nativeDeclination
  useEffect(() => {
    getDeclination()
      .then(setDeclination)
      .catch(() => {})
  }, [])

  // CQ-zone polygons — loaded once, only when the layer is first enabled.
  type CqZoneFeature = {
    type: 'Feature'
    properties: { cq_zone_number: number; cq_zone_name: string; cq_zone_name_loc: [number, number] }
    geometry: GeoPermissibleObjects
  }
  const [cqzones, setCqzones] = useState<CqZoneFeature[] | null>(null)
  const cqzonesOn = layers.cqzones.visible
  // Coverage layer flags (declared here so the CQ-zone geometry loads for the coverage layer too).
  const coverageOn = layers.coverage.visible
  const [coverageDim, setCoverageDim] = useState<'grids' | 'zones'>('grids')
  const needZoneGeo = cqzonesOn || (coverageOn && coverageDim === 'zones')
  useEffect(() => {
    if (!needZoneGeo || cqzones) return
    let live = true
    fetch(cqzonesUrl)
      .then((r) => r.json())
      .then((g) => live && setCqzones((g?.features as CqZoneFeature[]) ?? []))
      .catch(() => {})
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needZoneGeo])

  // ---- Coverage layer: what the operator has WORKED, colored on the globe. Configurable
  // dimension (grid squares vs CQ zones), derived from the log on the frontend so there's no
  // backend dependency. Fetched only while the layer + that dimension are active. ----
  const [nativeWorkedGrids, setWorkedGrids] = useState<Set<string> | null>(null)
  const [nativeWorkedZones, setWorkedZones] = useState<Set<number> | null>(null)
  const workedGrids=nativeWorkedGrids
  const workedZones=nativeWorkedZones
  useEffect(() => {
    if (!coverageOn || coverageDim !== 'grids' || workedGrids) return
    let live = true
    logSource()
      .ask({ kind: 'workedGrids' })
      .then((grids) => {
        if (!live) return
        setWorkedGrids(new Set(grids))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [coverageOn, coverageDim, workedGrids])
  useEffect(() => {
    if (!coverageOn || coverageDim !== 'zones' || workedZones) return
    let live = true
    getLogStats()
      .then((s) => live && setWorkedZones(new Set(s.byZone.map((z) => z.zone))))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [coverageOn, coverageDim, workedZones])
  // A MultiPolygon of the worked 4-char grid cells (each 2°×1°), rebuilt only when the set changes
  // — one path() call draws them all.
  const coverageGridGeo = useMemo(() => {
    if (!workedGrids || workedGrids.size === 0) return null
    const polys: number[][][][] = []
    for (const g of workedGrids) {
      const c = gridToLatLon(g)
      if (!c) continue
      const w = c.lon - 1
      const e = c.lon + 1
      const s = c.lat - 0.5
      const n = c.lat + 0.5
      polys.push([
        [
          [w, s],
          [e, s],
          [e, n],
          [w, n],
          [w, s],
        ],
      ])
    }
    return { type: 'MultiPolygon', coordinates: polys } as unknown as GeoPermissibleObjects
  }, [workedGrids])


  // The ink reader keeps this map's well as module state (`cssVarScope`); an unmounted map hands it back, so
  // the module never holds a removed map's element, and through it the whole detached tree it hung in.
  useEffect(() => () => invalidateCssVarCache(), [])
  // Draw.
  useEffect(() => {
    // Empty the cssVar memo BEFORE any token is read: each draw then resolves
    // each token exactly once (the point of the memo), and the first frame
    // after a theme switch can never paint from the old theme's cache.
    // A Dark map is read from the well (see `inkWellRef`); Street is MapLibre's map, in the UI theme.
    invalidateCssVarCache((paintStyle === 'dusk' || paintStyle === 'night') && kind !== 'street' ? inkWellRef.current : null)
    /** A basemap ink: the picked style's, or the theme's token where nothing is picked. */
    const baseInk = (token: MapToken) => stylePalette?.[token] ?? mapInk(token)
    const canvas = canvasRef.current
    const { w, h } = size
    if (!canvas || w === 0 || h === 0 || !me) return
    // Device px per LAYOUT px — `devScale`, not `devicePixelRatio`: under `.app`'s CSS zoom
    // the two differ, and using the latter is what made the map soft at any UI scale ≠ 100%.
    // See the devScale effect above.
    const dpr = devScale
    // `ms` scales every marker + marker label with the size of the map, so the icons read at
    // wall-display distance instead of staying pane-sized. See `markerScaleFor`.
    const ms = markerScale
    // RESIZE ONLY ON A REAL SIZE CHANGE. Assigning canvas.width/height DISCARDS the
    // backing store and allocates a fresh one even when the value is identical — and
    // this effect's deps carry `pulseTick` (1 s) and `aprsTick` (2 s), so the
    // unguarded form threw away a full-window bitmap every second: ~20 MB at
    // 3440x1440, which an operator watched as a 145->168 MB sawtooth in Task Manager
    // (2026-08-01). The pattern is Waterfall.tsx:335 and this file's own offscreen
    // canvases (:1467, :1576) — the main canvas simply never got it.
    // Load-bearing: setTransform + clearRect below stay UNCONDITIONAL. The resize was
    // implicitly resetting the transform and clearing the pixels; with it gone, both
    // must happen explicitly on every draw, and clearRect is what the redraw actually
    // needed all along.
    const devW = Math.round(w * dpr)
    const devH = Math.round(h * dpr)
    if (canvas.width !== devW || canvas.height !== devH) {
      canvas.width = devW
      canvas.height = devH
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    // WHAT THE CALLSIGN TAG KEEPS OFF: every marker as it is drawn, and every word lettered on the map.
    const marks: Mark[] = []
    const words: Box[] = []
    const boxOf = (ctx: CanvasRenderingContext2D, s: string, x: number, y: number): Box => {
      const tw = ctx.measureText(s).width
      const x0 = ctx.textAlign === 'center' ? x - tw / 2 : ctx.textAlign === 'right' ? x - tw : x
      const y0 = y - (ctx.textBaseline === 'middle' ? 7 : 11) * ms
      return { x0, y0, x1: x0 + tw, y1: y0 + 14 * ms }
    }
    const noteWords = (s: string, x: number, y: number) => {
      if (c) words.push(boxOf(ctx, s, x, y))
    }
    /** A marker label with a halo, so it reads over land, sea, relief raster and the greyline
     *  alike — MARKER_HALO's contrast trick applied to text, in the halo that stands off the
     *  label's own ink (`labelHalo`). Preserves the caller's fillStyle (the label's own ink) and
     *  only borrows the stroke. */
    const haloText = (s: string, x: number, y: number) => {
      noteWords(s, x, y)
      const fill = ctx.fillStyle
      ctx.lineJoin = 'round'
      ctx.lineWidth = Math.max(2, 2.6 * ms)
      ctx.strokeStyle = typeof fill === 'string' ? labelHalo(fill) : MARKER_HALO
      ctx.strokeText(s, x, y)
      ctx.fillStyle = fill
      ctx.fillText(s, x, y)
    }
    /** A marker outline at the current path — the "brighter" lever (see MARKER_HALO). */
    const haloStroke = (lw = 1) => {
      ctx.strokeStyle = MARKER_HALO
      ctx.lineWidth = lw * ms
      ctx.stroke()
    }

    const proj = projectionFor(w, h)
    // What the canvas now shows, for `lockOverlay`: on Street, this camera.
    drawnViewRef.current = kind === 'street' ? streetView : null
    lockOverlay()
    // Street before its map has said where it is: nothing to draw on yet.
    if (!proj) return
    if (centreRef) {
      const mid = proj.invert?.([w / 2, h / 2])
      centreRef.current =
        mid && Number.isFinite(mid[0]) && Number.isFinite(mid[1]) ? { lat: mid[1], lon: mid[0] } : (myQth ?? me)
    }
    const path = geoPath(proj, ctx)
    // A crowded map fits its stations' marks to their grid squares (features/mapMarks `markFit`); at street scale a
    // station is its square. The street map is a Mercator: its scale at the middle of the view, not at the equator.
    const degPx = pxPerDegree(proj) / (kind === 'street' ? Math.cos(((streetView?.center[1] ?? 0) * Math.PI) / 180) : 1)
    const inFrame = ({ xy: [x, y] }: { xy: [number, number] }) => x >= 0 && y >= 0 && x <= w && y <= h
    const onScreen = (layers.stations.visible ? placed.filter(inFrame).length : 0) + (layers.liveSpots.visible ? placedSpots.filter(inFrame).length : 0)
    const fit = markFit(streetScale ? 0 : onScreen, degPx, ms)
    /** Lay a layer's light (features/flatLight): on the World map its picture of the Earth, on the others that picture as
     *  they show it, worked out again only when the view or the picture changes. */
    const layLight = (name: string, light: Field, opacity: number) => {
      const deps = kind === 'world' ? [light, kind] : [light, kind, w, h, view, streetView, me, focusLL]
      let kept = lightsRef.current.get(name)
      if (!kept || kept.deps.length !== deps.length || deps.some((d, i) => d !== kept?.deps[i])) {
        const canvas = kept?.canvas ?? document.createElement('canvas')
        const lctx = canvas.getContext('2d')
        if (!lctx) return
        const pic = kind === 'world' ? { ...lightOnFlat(light), step: 1 } : lightOnRound(light, proj, kind, w, h)
        if (canvas.width !== pic.w) canvas.width = pic.w
        if (canvas.height !== pic.h) canvas.height = pic.h
        const img = lctx.createImageData(pic.w, pic.h)
        img.data.set(pic.px)
        lctx.putImageData(img, 0, 0)
        lightsRef.current.set(name, (kept = { canvas, step: pic.step, deps }))
      }
      const { canvas, step } = kept
      ctx.save()
      ctx.globalAlpha = opacity
      ctx.imageSmoothingEnabled = true
      if (kind === 'world') {
        const k = pxPerDegree(proj)
        for (const { tx, ty, clipX0, clipX1 } of equirectCopies(proj, w, h)) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(clipX0, 0, clipX1 - clipX0, h)
          ctx.clip()
          paintPicture(ctx, canvas, tx - 180 * k, ty - 90 * k, tx + 180 * k, ty + 90 * k, w, h)
          ctx.restore()
        }
      } else {
        if (kind !== 'street') {
          ctx.beginPath()
          path({ type: 'Sphere' })
          ctx.clip()
        }
        ctx.drawImage(canvas, 0, 0, canvas.width * step, canvas.height * step)
      }
      ctx.restore()
    }
    /** One label for an edge line (the aurora edge, the cap edge): at its point nearest the equator
     *  that is on screen, in the line's ink. */
    const edgeLabel = (lines: [number, number][][], text: string, ink: string) => {
      let best: [number, number] | null = null
      let bestLat = Infinity
      for (const line of lines) {
        for (const [lon, lat] of line) {
          if (Math.abs(lat) >= bestLat) continue
          const p = placePoint(kind, proj, { lat, lon })
          if (!p || p[0] < 40 || p[0] > w - 40 || p[1] < 12 || p[1] > h - 12) continue
          best = p
          bestLat = Math.abs(lat)
        }
      }
      if (!best) return
      ctx.font = `600 ${Math.round(10 * ms)}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineWidth = 3
      ctx.strokeStyle = MARKER_HALO
      ctx.fillStyle = ink
      ctx.strokeText(text, best[0], best[1] - 8 * ms)
      ctx.fillText(text, best[0], best[1] - 8 * ms)
    }
    const c = showQth && !streetScale ? placePoint(kind, proj, myQth ?? me) : null
    /** STREET SCALE (features/streetOverlay): a position known only by its grid square is drawn as
     *  that square, never as a pin on a street it does not know. Its name sits at the centre, where
     *  its hit target already is; `strong` is the hover or selection. The square is clamped to just
     *  outside the canvas, so a 4-character square at zoom 14 never hands the canvas a 180,000 px rect. */
    const drawSquare = (b: Bounds, ink: string, alpha: number, label: string, strong: boolean) => {
      const nw = proj([b.w, b.n])
      const se = proj([b.e, b.s])
      if (!nw || !se) return
      const x0 = Math.max(-8, nw[0])
      const y0 = Math.max(-8, nw[1])
      const x1 = Math.min(w + 8, se[0])
      const y1 = Math.min(h + 8, se[1])
      if (x1 > x0 && y1 > y0) {
        ctx.beginPath()
        ctx.rect(x0, y0, x1 - x0, y1 - y0)
        ctx.globalAlpha = alpha * 0.55
        ctx.strokeStyle = MARKER_HALO
        ctx.lineWidth = (strong ? 4.5 : 3) * ms
        ctx.stroke()
        ctx.globalAlpha = alpha
        ctx.strokeStyle = ink
        ctx.lineWidth = (strong ? 2.4 : 1.3) * ms
        ctx.stroke()
      }
      const mid = proj([(b.w + b.e) / 2, (b.s + b.n) / 2])
      if (!mid) return
      ctx.globalAlpha = alpha
      ctx.font = `${strong ? 600 : 500} ${Math.round(11 * ms)}px system-ui`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = ink
      haloText(label, mid[0], mid[1])
    }

    // ⭐ THE BASE MAP IS CACHED. Everything from the space backdrop to the coverage fill changes only
    // with the VIEW (projection, pan/zoom/spin, size, device scale, QTH), the theme (a built-in
    // theme and Night included) and those layers' own toggles — never with a decode, a spot, the 1 s
    // pulse or a hover. Re-projecting every
    // country outline, state border and graticule line for each of those redraws was most of the
    // 2-D map's idle cost, so it is drawn once into an offscreen canvas of the same device size and
    // blitted. Everything that follows (APRS onward) still draws live, in the same order as before.
    // Cost: one extra backing store the size of the map canvas.
    /** The APRS map's grid squares, in place of the 20° graticule wherever the view is local enough for them. */
    const aprsSquares = (ctx: CanvasRenderingContext2D, letter: (text: string, x: number, y: number) => void): boolean => {
      const corners = embedded?.aprs ? [[0, 0], [w, 0], [0, h], [w, h]].map((q) => proj.invert?.(q as [number, number])) : []
      if (corners.length === 0 || corners.some((q) => !q || !Number.isFinite(q[0]) || !Number.isFinite(q[1]))) return false
      const [lons, lats] = [corners.map((q) => q![0]), corners.map((q) => q![1])]
      const bounds = { w: Math.min(...lons), e: Math.max(...lons), s: Math.min(...lats), n: Math.max(...lats) }
      // Across the antimeridian the corners' longitudes say nothing about what lies between them.
      if (bounds.e - bounds.w > 180) return false
      const mid = (((bounds.s + bounds.n) / 2) * Math.PI) / 180
      return drawGridSquares(ctx, {
        bounds,
        pxPerLonDeg: pxPerDegree(proj) * (kind === 'world' ? 1 : Math.cos(mid)),
        place: (ll) => placePoint(kind, proj, ll),
        s: ms,
        ink: baseInk('--map-coast'),
        mono: cssVar('--font-mono') || 'monospace',
        opacity: layers.grid.opacity,
        names: !layers.gridLabels.visible,
        letter,
      })
    }
    const drawBase = (ctx: CanvasRenderingContext2D, path: ReturnType<typeof geoPath>, letters: Box[], lines?: CanvasRenderingContext2D) => {
      const letter = (s: string, x: number, y: number) => {
        letters.push(boxOf(ctx, s, x, y))
        ctx.fillText(s, x, y)
      }
      // Globe space backdrop: a star field + an atmospheric halo, so the orthographic
      // disc reads as a planet in space rather than a flat green coin. Read the disc
      // geometry straight off the projection so everything aligns with the sphere path
      // under any zoom/spin (orthographic: screen radius = scale, center = translate).
      const isGlobe = kind === 'globe'
      const [gcx, gcy] = proj.translate()
      const gR = proj.scale()
      if (isGlobe) {
        for (const s of stars) {
          ctx.globalAlpha = s.a
          ctx.beginPath()
          ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2)
          ctx.fillStyle = '#cdd9ec'
          ctx.fill()
        }
        ctx.globalAlpha = 1
        // Atmosphere: a soft blue halo just outside the limb, drawn BEFORE the body so
        // the sphere covers the inner half and only the outer glow shows.
        const atmo = ctx.createRadialGradient(gcx, gcy, gR * 0.9, gcx, gcy, gR * 1.19)
        atmo.addColorStop(0, 'rgba(104, 168, 226, 0)')
        atmo.addColorStop(0.42, 'rgba(120, 182, 240, 0.32)')
        atmo.addColorStop(0.6, MAP_ATMO) // brightest right at the limb
        atmo.addColorStop(1, 'rgba(104, 168, 226, 0)')
        ctx.beginPath()
        ctx.arc(gcx, gcy, gR * 1.19, 0, Math.PI * 2)
        ctx.fillStyle = atmo
        ctx.fill()
      }

      // On Street, MapLibre has drawn the land, the water and the streets underneath: none of the
      // planet below is drawn there, only what lies on top of it.
      if (kind !== 'street') {
        // Ocean / sphere body so the map has substance (and AEQD reads as a globe, not
        // floating coastlines). On the globe a radial gradient (lit toward a top-left
        // light source, deepening to a dark limb) gives the disc real spherical depth;
        // AEQD/World keep the flat sea fill. A soft rim defines the disc edge.
        ctx.globalAlpha = 1
        ctx.beginPath()
        path({ type: 'Sphere' } as unknown as Parameters<typeof path>[0])
        if (isGlobe) {
          const sea = ctx.createRadialGradient(
            gcx - gR * 0.38,
            gcy - gR * 0.38,
            gR * 0.05,
            gcx,
            gcy,
            gR * 1.02,
          )
          sea.addColorStop(0, baseInk('--map-ocean-lit'))
          sea.addColorStop(0.55, baseInk('--map-ocean'))
          sea.addColorStop(1, baseInk('--map-ocean-deep'))
          ctx.fillStyle = sea
        } else {
          ctx.fillStyle = baseInk('--map-ocean')
        }
        ctx.fill()
        ctx.strokeStyle = baseInk('--map-rim')
        ctx.lineWidth = 1
        ctx.stroke()

        // THE BASE GEOGRAPHY (basemap.ts): land, lakes, major rivers, US state lines (a CORE
        // operating layer: an op reads which STATE a spot or their own QTH sits in), country borders
        // and the coast, from the Natural Earth scale this zoom wants and only the tiles in view. The
        // flat World map is linear in lon/lat, so it draws cached tile paths under one transform and
        // lays the shaded relief over the land (the greyline night shading draws on top of it: a
        // day/night terrain map); the globe and the beam map stream the tiles through d3. The
        // 3-D globes draw the same lines over NASA's pictures of the Earth (features/globeBasemap.ts).
        const ppd = pxPerDegree(proj)
        const paint = {
          map: basemapAt(scaleFor(ppd)),
          region: visibleRegion(kind, proj, w, h),
          inks: {
            land: baseInk(isGlobe ? '--map-land-globe' : '--map-land'),
            water: baseInk('--map-ocean'),
            // The rim's blue: a step from the sea in every theme (lighter on a dark map, deeper on
            // a light one), so a river one pixel wide still reads against the land.
            river: baseInk('--map-rim'),
            coast: baseInk('--map-coast'),
            state: baseInk('--map-state'),
          },
          pxPerDeg: ppd,
          coast: layers.coast.visible ? layers.coast.opacity : 0,
          states: layers.states.visible ? layers.states.opacity : 0,
          lines,
        }
        if (kind === 'world') {
          // The flat map is turned to the operator's longitude, so the stored world is drawn in a copy
          // each side of the seam, each clipped to its own columns.
          const relief = layers.relief.visible ? reliefRef.current : null
          for (const { tx, ty, clipX0, clipX1, region } of equirectCopies(proj, w, h)) {
            for (const to of lines ? [ctx, lines] : [ctx]) {
              to.save()
              to.beginPath()
              to.rect(clipX0, 0, clipX1 - clipX0, h)
              to.clip()
            }
            paintEquirect(ctx, ppd, tx, ty, { ...paint, region }, relief
              ? (c) => paintRelief(c, relief, tx - 180 * ppd, ty - 90 * ppd, tx + 180 * ppd, ty + 90 * ppd, w, h, reliefAlphaFor(ppd) * layers.relief.opacity)
              : undefined)
            ctx.restore()
            lines?.restore()
          }
        } else {
          paintProjected(ctx, proj, paint)
        }
        if (lines) ctx.drawImage(lines.canvas, 0, 0, w, h)
      }
      // Globe limb darkening: deepen the sphere toward its edge (over ocean AND land)
      // so the curvature reads as 3-D. Clipped to the disc; drawn under greyline/spots
      // so stations stay bright.
      if (isGlobe) {
        const limb = ctx.createRadialGradient(gcx, gcy, gR * 0.6, gcx, gcy, gR)
        limb.addColorStop(0, 'rgba(2, 6, 14, 0)')
        limb.addColorStop(1, 'rgba(2, 6, 14, 0.5)')
        ctx.save()
        ctx.beginPath()
        path({ type: 'Sphere' } as unknown as Parameters<typeof path>[0])
        ctx.clip()
        ctx.fillStyle = limb
        ctx.fillRect(gcx - gR * 1.1, gcy - gR * 1.1, gR * 2.2, gR * 2.2)
        ctx.restore()
      }
      // THE GRID LADDER ON STREET: field, square, subsquare and extended square (features/streetOverlay),
      // down to the finest level whose cells are still GRID_LINE_MIN_PX wide, each coarser level's lines
      // heavier than the finer ones inside it. In the theme's ink: Street follows the UI theme, where the
      // other maps keep their own palette. Parallels are straight on a Mercator, so both sets of lines are
      // drawn straight across the canvas.
      const streetBox = kind === 'street' ? streetBounds(proj, w, h) : null
      if (layers.grid.visible && streetBox) {
        const finest = gridLevelFor(pxPerDegree(proj), GRID_LINE_MIN_PX)
        ctx.strokeStyle = cssVar('--text-dim')
        for (const l of GRID_LEVELS) {
          if (!finest || l.chars > finest.chars) break
          const { lons, lats } = gridEdges(l, streetBox.w, streetBox.s, streetBox.e, streetBox.n)
          ctx.globalAlpha = layers.grid.opacity * (l === finest ? 0.5 : 0.85)
          ctx.lineWidth = l === finest ? 0.6 : 1.3
          ctx.beginPath()
          for (const lon of lons) {
            const x = proj([lon, 0])?.[0]
            if (x == null) continue
            ctx.moveTo(x, 0)
            ctx.lineTo(x, h)
          }
          for (const lat of lats) {
            const y = proj([0, lat])?.[1]
            if (y == null) continue
            ctx.moveTo(0, y)
            ctx.lineTo(w, y)
          }
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      } else if (layers.grid.visible && !aprsSquares(ctx, letter)) {
        // In the map's own line ink, not the UI's border colour: the grid lies on the basemap, and
        // has to read on it in either UI theme.
        ctx.globalAlpha = layers.grid.opacity * 0.6
        ctx.beginPath()
        path(graticule())
        ctx.strokeStyle = baseInk('--map-coast')
        ctx.lineWidth = 0.5
        ctx.stroke()
      }
      // THE RINGS ROUND THE OPERATOR on the APRS map: whole miles or kilometres, every second one stronger.
      if (aprsRings.length > 0 && myQth) {
        ctx.strokeStyle = kind === 'street' ? cssVar('--text-dim') : baseInk('--map-coast')
        for (const [i, ring] of aprsRings.entries()) {
          ctx.globalAlpha = i % 2 ? 0.62 : 0.4
          ctx.lineWidth = (i % 2 ? 1 : 0.8) * ms
          ctx.beginPath()
          path(rangeRing(myQth, ring.km))
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }
      // Maidenhead labels on Street: every cell of the finest level that holds an 8-character name, so
      // the ladder runs on to 6-character subsquares and, near zoom 13, to 8-character extended squares.
      if (layers.gridLabels.visible && streetBox) {
        const l = gridLevelFor(pxPerDegree(proj), GRID_LABEL_MIN_PX)
        if (l) {
          ctx.globalAlpha = layers.gridLabels.opacity
          ctx.fillStyle = cssVar('--text-dim')
          ctx.font = `500 11px ${cssVar('--font-mono') || 'monospace'}`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          for (const cell of gridCells(l, streetBox.w, streetBox.s, streetBox.e, streetBox.n)) {
            const p = proj([cell.lon, cell.lat])
            if (p) letter(cell.name, p[0], p[1])
          }
          ctx.globalAlpha = 1
        }
      }
      // Maidenhead labels (default off): 2-char FIELD letters when a field spans
      // enough pixels to read, densifying to 4-char squares only inside fields
      // that are large on screen (zoomed in) — bounded work, nothing at low zoom.
      else if (layers.gridLabels.visible) {
        ctx.globalAlpha = layers.gridLabels.opacity
        ctx.fillStyle = cssVar('--text-faint')
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const mono = cssVar('--font-mono') || 'monospace'
        for (const l of maidenheadLabels(kind, proj, w, h)) {
          ctx.font = l.square ? `500 11px ${mono}` : `600 ${Math.min(22, 10 + l.fieldW / 40)}px ${mono}`
          letter(l.text, l.x, l.y)
        }
        ctx.globalAlpha = 1
      }
      // CQ-zone boundaries (MIT, HB9HIL) — thin amber borders + zone numbers at
      // each zone's label anchor. Only drawn once the lazy asset has loaded.
      if (layers.cqzones.visible && cqzones) {
        ctx.globalAlpha = layers.cqzones.opacity
        ctx.strokeStyle = 'rgba(217, 164, 65, 0.75)'
        ctx.lineWidth = 0.8
        for (const f of cqzones) {
          ctx.beginPath()
          path(f.geometry)
          ctx.stroke()
        }
        ctx.font = `700 12px ${cssVar('--font-mono') || 'monospace'}`
        ctx.fillStyle = 'rgba(217, 164, 65, 0.9)'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        for (const f of cqzones) {
          const [lat, lon] = f.properties.cq_zone_name_loc
          const p = placePoint(kind, proj, { lat, lon })
          if (p) letter(String(f.properties.cq_zone_number), p[0], p[1])
        }
        ctx.globalAlpha = 1
      }
      // Coverage: fill the operator's WORKED grid squares / CQ zones so award progress (VUCC / WAZ)
      // reads at a glance. Behind the layer toggle + opacity; the data is lazy-loaded above.
      if (layers.coverage.visible) {
        ctx.globalAlpha = layers.coverage.opacity
        ctx.fillStyle = 'rgba(78, 163, 255, 0.5)' // the "worked/confirm" blue from the map legend
        if (coverageDim === 'grids' && coverageGridGeo) {
          ctx.beginPath()
          path(coverageGridGeo)
          ctx.fill()
        } else if (coverageDim === 'zones' && cqzones && workedZones) {
          for (const f of cqzones) {
            if (!workedZones.has(f.properties.cq_zone_number)) continue
            ctx.beginPath()
            path(f.geometry)
            ctx.fill()
          }
        }
        ctx.globalAlpha = 1
      }
    }
    // A dark basemap shades its night deeper (`nightShadeFor`), and its coasts are laid over it once more below; Street is
    // MapLibre's map, shaded as before.
    const shade = kind === 'street' ? nightShadeFor('') : nightShadeFor(baseInk(kind === 'globe' ? '--map-land-globe' : '--map-land'))
    const nightLines = layers.daynight.visible && shade.ink === NIGHT_DARK_INK && (layers.coast.visible || layers.states.visible)
    const baseDeps = [kind, w, h, dpr, view, streetView, me, focusLL, theme, colourRoles, paintStyle, reliefReady, basemapRev, stars, layers.relief, layers.coast, layers.states, layers.grid, layers.gridLabels, layers.cqzones, layers.coverage, cqzones, coverageDim, coverageGridGeo, workedZones, aprsRings, nightLines]
    const cache = baseRef.current
    const base = cache.canvas ?? (cache.canvas = document.createElement('canvas'))
    if (
      base.width !== devW ||
      base.height !== devH ||
      baseDeps.length !== cache.deps.length ||
      baseDeps.some((d, k) => d !== cache.deps[k])
    ) {
      if (base.width !== devW) base.width = devW
      if (base.height !== devH) base.height = devH
      const bctx = base.getContext('2d')
      if (bctx) {
        bctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        bctx.clearRect(0, 0, w, h)
        cache.letters = []
        const lines = nightLines ? (cache.lines ?? document.createElement('canvas')) : null
        if (lines && lines.width !== devW) lines.width = devW
        if (lines && lines.height !== devH) lines.height = devH
        const lctx = lines?.getContext('2d')
        cache.lines = lctx ? lines : null
        cache.cutAt = null
        if (!cache.lines) cache.cut = null // a light style, or the night side off: its memory goes back
        lctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
        lctx?.clearRect(0, 0, w, h)
        drawBase(bctx, geoPath(proj, bctx), cache.letters, lctx ?? undefined)
        cache.deps = baseDeps
      }
    }
    // Device pixels onto device pixels (the transform maps w×h layout px to devW×devH).
    ctx.globalAlpha = 1
    ctx.drawImage(base, 0, 0, w, h)
    // APRS stations (features/aprsMapDraw). Fed by the APRS section rather than polled here, so the layer is inert on
    // Connect unless someone turns it on and something supplies it.
    if (layers.aprs.visible && aprs && aprs.length > 0) {
      const sel = selectedAprs ? selectedAprs.toUpperCase() : null
      const positioned = aprs.filter((a) => a.lat != null && a.lon != null)
      // TRAILS, under every symbol: where each moving station has been (features/aprsMap
      // `aprsTrail`), in its family's colour, the selection's in the accent and heavier with a dot
      // at each report. A run of points the view cannot show (the Globe's far side) breaks the line
      // rather than joining across it.
      if (aprsTracks) {
        for (const a of positioned) {
          const pts = aprsTrail(a, aprsNow, aprsTrailMin)
          if (pts.length === 0) continue
          const isSel = sel != null && a.call.toUpperCase() === sel
          const sym = resolveSymbol(a.symbolTable, a.symbolCode)
          const ink = isSel ? '#5eead4' : cssVar(CATEGORY_VAR[symbolCategory(sym.glyph)]) || 'rgba(203, 213, 225, 0.95)'
          const fade = ageFade(a.lastHeardUnix, aprsNow, aprsFadeAfterMin, aprsTtlMin)
          const xy = pts.map((q) => placePoint(kind, proj, q))
          ctx.save()
          ctx.globalAlpha = layers.aprs.opacity * fade * (isSel ? 0.95 : 0.7)
          ctx.strokeStyle = ink
          ctx.lineWidth = (isSel ? 2.6 : 1.6) * ms
          ctx.lineJoin = 'round'
          ctx.lineCap = 'round'
          ctx.beginPath()
          let pen = false
          for (const q of xy) {
            if (!q) {
              pen = false
              continue
            }
            if (pen) ctx.lineTo(q[0], q[1])
            else ctx.moveTo(q[0], q[1])
            pen = true
          }
          ctx.stroke()
          if (isSel) {
            ctx.fillStyle = ink
            for (const q of xy) {
              if (!q) continue
              ctx.beginPath()
              ctx.arc(q[0], q[1], 2.2 * ms, 0, Math.PI * 2)
              ctx.fill()
            }
          }
          ctx.restore()
        }
      }
      // The marks first, so the rings' names and the callsign tag keep off them. An arrow's tip is one too.
      for (const q of aprsMarks.stations) {
        const { a, x, y, r } = q
        const isSel = a.call.toUpperCase() === sel
        marks.push({ x, y, r: r + stationRim(a, isSel, ms) })
        const arrow = arrowOf(q, ms)
        if (arrow) marks.push(arrow.head)
      }
      for (const g of aprsMarks.groups) marks.push({ x: g.x, y: g.y, r: g.r + ms })
      const mono = cssVar('--font-mono') || 'monospace'
      const ringNames = myQth
        ? drawRingNames(ctx, { me: myQth, rings: aprsRings, place: (ll) => placePoint(kind, proj, ll), map: { w, h }, s: ms, marks: c ? [...marks, { x: c[0], y: c[1], r: 11 * ms }] : marks, panels, ink: cssVar('--text-dim'), paper: cssVar('--bg'), mono })
        : []
      words.push(...ringNames)
      drawAprsStations(ctx, {
        stations: aprsMarks.stations,
        groups: aprsMarks.groups,
        heard: (aprsRoster ?? aprs).filter((a) => a.lat != null && a.lon != null),
        selected: selectedAprs ?? null,
        labels: aprsLabels,
        symbols: aprsSymbolsOn,
        place: (ll) => placePoint(kind, proj, ll),
        map: { w, h },
        s: ms,
        nowSec: aprsNow,
        fadeAfterMin: aprsFadeAfterMin,
        ttlMin: aprsTtlMin,
        opacity: layers.aprs.opacity,
        units,
        me: myQth,
        mePx: myQth && placePoint(kind, proj, myQth),
        keepOff: [...panels, ...ringNames],
        ink: (token, fallback) => cssVar(token, fallback) || fallback,
        letter: haloText,
      })
      ctx.globalAlpha = 1
    } else if (myQth && aprsRings.length > 0) {
      words.push(...drawRingNames(ctx, { me: myQth, rings: aprsRings, place: (ll) => placePoint(kind, proj, ll), map: { w, h }, s: ms, marks: c ? [{ x: c[0], y: c[1], r: 11 * ms }] : [], panels, ink: cssVar('--text-dim'), paper: cssVar('--bg'), mono: cssVar('--font-mono') || 'monospace' }))
    }

    // Amateur satellites: mini satellite icons at the INTERPOLATED live
    // position (the track lets the icon actually move between 30 s polls),
    // a fading trail of where the bird just was, and a dashed projection of
    // where it's going. Chased birds add their footprint ring. Null = nothing.
    placedSatsRef.current = [] // cleared every draw so a hidden layer has no ghost hitboxes
    if (layers.sats.visible && sats) {
      const chaseKeys = satChaseKeys()
      // ★-only filter (the Passes-pane chip; one surface-scoped key shared with
      // the globe). The stars are read per draw — the ~1 s sat tick then picks
      // them up without a poll. The ★/All choice is this window's `satFav`, the
      // value its chip shows, which SAT_CHASE_EVENT keeps in step with the
      // Passes pane and the globe here. Read out of storage per draw, it made a
      // pop-out with no choice of its own follow the MAIN window's chip live:
      // the main window flipped to All and the pop-out filled with every bird,
      // its own chip still reading ★ (2026-10-04). The EMBEDDED detail globe is
      // exempt: it must show the clicked bird starred or not (and solos it below
      // anyway).
      const shownBirds =
        !embedded && satFav ? filterSatsToChased(sats.birds, chaseKeys) : sats.birds
      // Whole seconds: a redraw under a moving pointer finds every bird where it was, and so the night side's picture too.
      const nowSecs = Math.floor(Date.now() / 1000)
      // Lerp helper along a track — lon wraps through ±180 correctly.
      const posAt = (track: [number, number, number][], t: number): LatLon | null => {
        if (track.length === 0) return null
        if (t <= track[0][0]) return { lat: track[0][1], lon: track[0][2] }
        for (let i = 1; i < track.length; i++) {
          if (t <= track[i][0]) {
            const [t0, la0, lo0] = track[i - 1]
            const [t1, la1, lo1] = track[i]
            const f = (t - t0) / Math.max(1, t1 - t0)
            let dlon = lo1 - lo0
            if (dlon > 180) dlon -= 360
            if (dlon < -180) dlon += 360
            let lon = lo0 + f * dlon
            if (lon > 180) lon -= 360
            if (lon < -180) lon += 360
            return { lat: la0 + f * (la1 - la0), lon }
          }
        }
        const last = track[track.length - 1]
        return { lat: last[1], lon: last[2] }
      }
      // Stroke a track segment as short projected legs, breaking at the
      // dateline (a long pixel jump = a wrap, not a path) and at the Globe's
      // horizon (a point behind the planet has no place on the map). On Street a leg
      // between two fixes can be thousands of px long without wrapping, so a wrap there is
      // a jump of half the world's width.
      const wrapPx = kind === 'street' ? pxPerDegree(proj) * 180 : w / 2
      const strokeTrack = (pts: LatLon[], style: string, dash: number[]) => {
        ctx.strokeStyle = style
        ctx.setLineDash(dash)
        ctx.lineWidth = 1.2
        let prev: [number, number] | null = null
        ctx.beginPath()
        for (const ll of pts) {
          const q = placePoint(kind, proj, ll)
          if (!q) {
            prev = null
            continue
          }
          if (prev && Math.hypot(q[0] - prev[0], q[1] - prev[1]) < wrapPx) {
            ctx.moveTo(prev[0], prev[1])
            ctx.lineTo(q[0], q[1])
          }
          prev = q
        }
        ctx.stroke()
        ctx.setLineDash([])
      }
      ctx.font = `500 ${Math.round(10 * ms)}px ${cssVar('--font-mono') || 'monospace'}`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      // ⭐ THE DETAIL GLOBE SHOWS ONE BIRD, NOT ALL OF THEM. Every satellite drew
      // its own past trail + dashed projection, so opening a single bird's detail
      // produced a globe criss-crossed with a dozen unrelated tracks and the pass
      // you actually clicked was unreadable. Operator, 2026-07-29: "it's giving me
      // a lot of trails of other satellites, which makes things look confusing ...
      // when you click on something, maybe you only see that satellite."
      //
      // Scoped to the EMBEDDED detail globe via `focusSat`. The full Connect/map
      // satellite layer is unchanged — there, seeing every bird at once is the
      // whole point of turning the layer on.
      const soloSat = focusSat ? focusSat.toUpperCase() : null
      // Name labels are de-collided AFTER the loop (two clustered birds would
      // otherwise overprint each other's designation), so the loop only
      // collects their anchors + measured widths here.
      const satLabels: { text: string; x: number; w: number; y: number }[] = []
      for (const b of shownBirds) {
        if (soloSat && b.name.toUpperCase() !== soloSat) continue
        const isChased = isSatChased(b.name, b.norad, chaseKeys)
        const live = posAt(b.track, nowSecs) ?? { lat: b.lat, lon: b.lon }
        const p = placePoint(kind, proj, live)
        const color = isChased ? '#5eead4' : 'rgba(148, 163, 184, 0.95)'
        // Trail (past → now): drawn in two halves so the older half fades.
        const past = b.track.filter(([t]) => t <= nowSecs).map(([, la, lo]) => ({ lat: la, lon: lo }))
        const future = b.track.filter(([t]) => t > nowSecs).map(([, la, lo]) => ({ lat: la, lon: lo }))
        past.push(live)
        ctx.globalAlpha = layers.sats.opacity * 0.25
        strokeTrack(past.slice(0, Math.ceil(past.length / 2)), color, [])
        ctx.globalAlpha = layers.sats.opacity * 0.55
        strokeTrack(past.slice(Math.floor(past.length / 2)), color, [])
        // Projection (now → ahead): dashed.
        ctx.globalAlpha = layers.sats.opacity * 0.45
        strokeTrack([live, ...future], color, [3, 4])
        ctx.globalAlpha = layers.sats.opacity
        // A chased bird's footprint is an area, clipped at the Globe's horizon by geoPath: part of it
        // can face the viewer while the bird itself is behind the planet, so it is drawn first.
        if (isChased) {
          ctx.strokeStyle = 'rgba(94, 234, 212, 0.55)'
          ctx.setLineDash([4, 4])
          ctx.lineWidth = 1
          ctx.beginPath()
          path(rangeRing(live, b.footprintKm))
          ctx.stroke()
          ctx.setLineDash([])
        }
        if (!p) {
          continue // bird itself is on the far side / off-frame
        }
        // Mini satellite icon: body + solar panels, tilted 45° so it reads as
        // a bird, not a box. Scales slightly up for chased birds. The shape is
        // features/satIcon — the sky dome renders the same glyph in SVG, and a
        // second hand-tuned copy would drift on the first tweak.
        const sc = (isChased ? 1.25 : 1) * ms
        ctx.save()
        ctx.translate(p[0], p[1])
        ctx.rotate((SAT_ICON_TILT_DEG * Math.PI) / 180)
        ctx.fillStyle = color
        for (const r of SAT_ICON_RECTS) ctx.fillRect(r.x * sc, r.y * sc, r.w * sc, r.h * sc)
        ctx.restore()
        // Hover ring, plus a persistent ring around the embedded detail's focus
        // bird so the one being inspected is findable at a glance.
        if (b.name === hoverKey || b.name === focusSat) {
          ctx.strokeStyle = color
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.arc(p[0], p[1], 11 * sc, 0, Math.PI * 2)
          ctx.stroke()
        }
        satLabels.push({
          text: b.name,
          x: p[0] + 9 * sc,
          w: ctx.measureText(b.name).width,
          y: p[1],
        })
        placedSatsRef.current.push({ name: b.name, norad: b.norad, x: p[0], y: p[1], chased: isChased })
        marks.push({ x: p[0], y: p[1], r: 11 * sc })
      }
      // Designation labels, de-collided (band-map push-down/compress-up adapted
      // to 2-D — mapLabels.ts) and in explicit label ink: the old inline
      // fillText inherited whatever fillStyle the previous layer left behind.
      if (satLabels.length > 0) {
        const rowH = 12 * ms // 10 px mono line + breathing room, scaled with the labels
        const ys = decollideLabels(satLabels, rowH, rowH / 2, h - rowH / 2)
        ctx.globalAlpha = layers.sats.opacity
        ctx.fillStyle = cssVar('--text') || '#e2e8f0'
        satLabels.forEach((l, i) => haloText(l.text, l.x, ys[i]))
      }
      ctx.globalAlpha = 1
    }
    if (layers.rings.visible && kind !== 'world') {
      ctx.globalAlpha = layers.rings.opacity
      // The map's line ink, like the grid: the rings lie on the basemap, not on a UI surface.
      ctx.strokeStyle = baseInk('--map-coast')
      ctx.setLineDash([3, 3])
      ctx.lineWidth = 0.75
      for (const km of RINGS_KM) {
        ctx.beginPath()
        path(rangeRing(me, km))
        ctx.stroke()
      }
      ctx.setLineDash([])
    }
    ctx.globalAlpha = 1

    // Day/night terminator (greyline): shade the night hemisphere with graduated
    // civil/nautical/astronomical twilight (nested caps around the antisolar point,
    // alpha accumulating toward full night), then stroke the day/night line in warm
    // gold — the twice-daily greyline DX window. Drawn over the basemap but UNDER
    // spots/openings so stations stay bright on the dark side.
    if (layers.daynight.visible) {
      const term = terminator(skyMs)
      ctx.fillStyle = shade.ink
      for (const cap of term.caps) {
        ctx.globalAlpha = layers.daynight.opacity * shade.alpha // stacks: twilight → core
        ctx.beginPath()
        path(cap)
        ctx.fill()
      }
      // ON A DARK MAP the shading takes the coasts and borders down with the land, so they are laid over it once more, round
      // the marks and names already drawn (the satellites' and the APRS stations'). Both cuts are made in a picture that is
      // kept until the lines, the sky or a mark changes: a clip along the day/night line at every redraw cost more than the
      // shading, and one for each mark and name ten times the whole map with every satellite shown.
      const cutAt = nightLines ? JSON.stringify([skyMs, marks, words]) : null
      if (nightLines && cache.lines && cache.cutAt !== cutAt) {
        const cut = cache.cut ?? document.createElement('canvas')
        if (cut.width !== devW) cut.width = devW
        if (cut.height !== devH) cut.height = devH
        const cctx = cut.getContext('2d')
        cache.cut = cctx ? cut : null
        if (cctx) {
          cctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          cctx.clearRect(0, 0, w, h)
          cctx.drawImage(cache.lines, 0, 0, w, h)
          cctx.globalCompositeOperation = 'destination-in'
          cctx.beginPath()
          geoPath(proj, cctx)(term.caps[0]) // the widest: the whole night side
          cctx.fill()
          if (marks.length + words.length > 0) {
            // All in one fill. Every shape turns the same way, so two that overlap are both taken out there.
            cctx.globalCompositeOperation = 'destination-out'
            cctx.beginPath()
            for (const m of marks) {
              cctx.moveTo(m.x + m.r, m.y)
              cctx.arc(m.x, m.y, m.r, 0, Math.PI * 2)
            }
            for (const b of words) cctx.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)
            cctx.fill()
          }
          cctx.globalCompositeOperation = 'source-over'
          cache.cutAt = cutAt
        }
      }
      if (nightLines && cache.lines && cache.cut) {
        ctx.globalAlpha = layers.daynight.opacity * NIGHT_LINES
        ctx.drawImage(cache.cut, 0, 0, w, h)
      }
      ctx.globalAlpha = layers.daynight.opacity * 0.85
      ctx.beginPath()
      path(term.line)
      ctx.strokeStyle = GREYLINE_INK
      ctx.lineWidth = 1.1
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    // SOLAR-FLARE ABSORPTION (NOAA D-RAP): during an M/X flare the sunlit
    // hemisphere's D-layer absorbs HF — strongest under the sun, tapering as
    // cos(χ)^0.75, zero at the terminator (flares are line-of-sight). The field
    // is sampled by flareField() (subsolar point hoisted — this loop runs on
    // every drag frame) and splatted additively at 1/3 res like the heat layer;
    // color = the LOCAL Highest Affected Frequency (fire palette), alpha
    // breathes on the 1 s pulse tick (faster = stronger flare). The animated
    // sun + rays live on the separate fx canvas (below). Drawn over the night
    // shading, under spots/stations, so real activity stays legible.
    if (flareShown && flareFoot && flareFlux) {
      const hw = Math.max(1, Math.floor(w / 3))
      const hh = Math.max(1, Math.floor(h / 3))
      const off =
        flareCanvasRef.current ?? (flareCanvasRef.current = document.createElement('canvas'))
      if (off.width !== hw) off.width = hw
      if (off.height !== hh) off.height = hh
      const fctx = off.getContext('2d')
      if (fctx) {
        fctx.clearRect(0, 0, hw, hh)
        fctx.globalCompositeOperation = 'lighter'
        const r = Math.max(1, flareRScale(flareFlux))
        // Live time like the heat pulse — the 1 s pulseTick forces the redraws. Frozen (an old GOES
        // sample): no breath.
        const pulse = flarePulsing ? 0.8 + 0.2 * Math.sin((Date.now() * 2 * Math.PI) / flarePulsePeriodMs(r)) : 1
        const splat = Math.max(8, Math.min(w, h) * 0.03) / 3
        for (const s of flareFoot.field) {
          const p = placePoint(kind, proj, { lat: s.lat, lon: s.lon }) // null on the far side
          if (!p) continue
          const [cr, cg, cb] = flareInk(s.haf)
          const x = p[0] / 3
          const y = p[1] / 3
          const grad = fctx.createRadialGradient(x, y, 0, x, y, splat)
          grad.addColorStop(0, `rgb(${cr}, ${cg}, ${cb})`)
          grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`)
          fctx.globalAlpha = 0.1 * (0.3 + 0.7 * (s.haf / flareHafNow)) * pulse
          fctx.fillStyle = grad
          fctx.beginPath()
          fctx.arc(x, y, splat, 0, Math.PI * 2)
          fctx.fill()
        }
        ctx.globalAlpha = layers.flare.opacity
        ctx.imageSmoothingEnabled = true
        ctx.drawImage(off, 0, 0, w, h)
        ctx.globalAlpha = 1
      }
      // PER-BAND RINGS round the sub-solar point (flareNow `bandRings`): in each band's colour (the shared
      // palette the globe paints its rings in; the spot table above has no 60 m), where
      // it loses 1 dB (dashed — weakened) and 10 dB (solid — out). Drawn from NOAA's grid when that is
      // the footprint, so the lines are NOAA's. Labelled at md and up, at each 1 dB ring's sunward-north
      // point; never labelled where the map is small.
      if (flareRings.length > 0) {
        ctx.globalAlpha = Math.min(1, layers.flare.opacity + 0.2)
        ctx.lineWidth = 1.4
        for (const ring of flareRings) {
          ctx.setLineDash(ring.db === 1 ? [5, 4] : [])
          ctx.strokeStyle = bandInk(ring.band)
          ctx.beginPath()
          path({ type: 'LineString', coordinates: ring.ring } as unknown as GeoPermissibleObjects)
          ctx.stroke()
        }
        ctx.setLineDash([])
        if (ringLabels) {
          ctx.font = `600 ${Math.round(10 * ms)}px system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.lineWidth = 3
          ctx.strokeStyle = MARKER_HALO
          // Highest band first (the innermost ring, the one most worth naming); a label that would
          // land on one already placed is skipped — the wide low-band rings converge at the map's edge.
          const placedLabels: [number, number][] = []
          for (const ring of [...flareRings].reverse()) {
            if (ring.db !== 1) continue
            const [lon, lat] = ring.ring[0]
            const p = placePoint(kind, proj, { lat, lon })
            if (!p || placedLabels.some(([x, y]) => Math.abs(x - p[0]) < 28 * ms && Math.abs(y - p[1]) < 12 * ms)) continue
            placedLabels.push(p)
            ctx.fillStyle = bandInk(ring.band)
            ctx.strokeText(ring.band, p[0], p[1])
            noteWords(ring.band, p[0], p[1])
            ctx.fillText(ring.band, p[0], p[1])
          }
        }
        ctx.globalAlpha = 1
      }
    }

    // THE SUN AND THE MOON where each is overhead. Both move with the 60 s greyline clock and have no
    // clock of their own. Over the night shading and the flare field so neither dims them; under the
    // spots and stations the operator clicks.
    if (layers.sunMoon.visible) {
      ctx.globalAlpha = layers.sunMoon.opacity
      // The sun, on a quiet sun as well as during a flare. The flare layer draws a sun only while an
      // M-class flare is on (animated, on its own canvas below), so without this the map had no sun
      // at all on a quiet day. While the flare layer's sun is up this one stands down: the two are
      // never drawn together.
      const ss = subsolarPoint(skyMs)
      const sp = !flarePulsing && inView(kind, proj, ss) ? project(proj, ss) : null
      // Below the flare gate a C-class flare warms the disc toward orange (flareNow `sunWarmth`); its
      // class is on the disc's hover. A flare-layer visual: with that layer off the sun stays the
      // theme's, as it does on a scrubbed sky (another hour's).
      const sunInk = warmSunInk(skyInk('--map-sun'), layers.flare.visible && !skyScrubbed ? sunWarmth(xrayEff) : 0)
      if (sp) {
        marks.push({ x: sp[0], y: sp[1], r: SUN_REACH * SUN_DISC * ms })
        drawSun(ctx, sp[0], sp[1], SUN_DISC * ms, sunInk, MARKER_HALO)
      }
      // The moon, in its phase, lit as it looks from the operator's hemisphere: a waxing moon is lit
      // on the right in the north and on the left in the south. A flare leaves it alone.
      const moon = moonAt(skyMs)
      const mp = inView(kind, proj, moon.sublunar) ? project(proj, moon.sublunar) : null
      if (mp) {
        marks.push({ x: mp[0], y: mp[1], r: 1.3 * MOON_DISC * ms })
        const south = (myQth ?? me).lat < 0
        const inks = { lit: skyInk('--map-moon-lit'), dark: skyInk('--map-moon-dark') }
        drawMoon(ctx, mp[0], mp[1], MOON_DISC * ms, moon.illuminated, moon.waxing !== south, inks, MARKER_HALO)
      }
      ctx.globalAlpha = 1
    }

    // MUF field — the maximum usable frequency WHERE, as a coarse heatmap (7→35 MHz on
    // the colormap): live where an ionosonde is within range (IDW-blended), the foF2 model
    // out over the oceans. Tells you at a glance which bands the ionosphere supports where.
    // Gated to the Expert layer panel + off by default; the on-map legend maps color→band.
    if (layers.muf.visible) {
      // Live ionosonde MUF fixes, drawn as DIAMONDS colored by band (blue = low,
      // red = high) — real measured points, not an interpolated field. The shape
      // deliberately differs from the round station/spot dots: these are DATA
      // markers (hover explains them), not clickable stations — round dots =
      // stations you can click, diamonds = measurements.
      ctx.globalAlpha = layers.muf.opacity
      for (const s of mufStations) {
        const p = placePoint(kind, proj, { lat: s.lat, lon: s.lon })
        if (!p) continue
        const r = 3.8 * ms
        marks.push({ x: p[0], y: p[1], r: r + ms })
        ctx.beginPath()
        ctx.moveTo(p[0], p[1] - r)
        ctx.lineTo(p[0] + r, p[1])
        ctx.lineTo(p[0], p[1] + r)
        ctx.lineTo(p[0] - r, p[1])
        ctx.closePath()
        ctx.fillStyle = mufDotColor(s.muf)
        ctx.fill()
        haloStroke(1)
      }
      ctx.globalAlpha = 1
    }

    // THE BEAM HEADING (features/beamHeading): the rotator's bearing from the station as a great-circle line on a thin
    // dark edge, and the beam's two sides dashed: the 3-D globe's own. Here the sides have the dark edge too: by day
    // and in the light theme this map is pale, and near-white dashes alone are lost on it.
    if (layers.beam.visible && beamAz != null && me) {
      const { heading, sides } = beamLines(me, beamAz)
      const { ink, px, sidePx, edgeInk, edgeAlpha, edgePx } = BEAM_LINE
      const line = (pts: LatLon[], color: string, width: number, alpha: number) => {
        ctx.beginPath()
        let was: [number, number] | null = null
        for (const ll of pts) {
          const p = placePoint(kind, proj, ll)
          // Half the world in one step is the World view's seam, not the beam.
          if (p && was && Math.abs(p[0] - was[0]) < 3.2 * proj.scale()) ctx.lineTo(p[0], p[1])
          else if (p) ctx.moveTo(p[0], p[1])
          was = p
        }
        ctx.strokeStyle = color
        ctx.lineWidth = width * ms
        ctx.globalAlpha = layers.beam.opacity * alpha
        ctx.stroke()
      }
      const edged = (pts: LatLon[], width: number) => {
        line(pts, edgeInk, width + 2 * edgePx, edgeAlpha)
        line(pts, ink, width, 1)
      }
      edged(heading, px)
      ctx.setLineDash([9 * ms, 5.5 * ms])
      for (const side of sides) edged(side, sidePx)
      ctx.setLineDash([])
      ctx.globalAlpha = 1
    }

    // MUF RINGS: where each band's MUF edge lies (features/conditions/mufContours), in the band's own colour.
    // A ring alone does not say which side is open, so ticks stand on its OPEN side; a loop with the band
    // closed inside (a low auroral island) is labelled "30m closed", the others with the band's name.
    if (layers.mufBands.visible && mufRingLines.length > 0) {
      ctx.globalAlpha = layers.mufBands.opacity
      ctx.lineWidth = 1.6 * ms
      ctx.font = `${Math.round(10 * ms)}px ${cssVar('--font-mono') || 'monospace'}`
      for (const ring of mufRingLines) {
        if (ring.lines.length === 0) continue
        ctx.strokeStyle = BAND_COLOR[ring.band] ?? GREYLINE_INK
        ctx.beginPath()
        path({ type: 'MultiLineString', coordinates: ring.lines.map((l) => l.map(([la, lo]) => [lo, la])) })
        ctx.stroke()
        ctx.beginPath()
        for (const t of ring.openTicks) {
          const a = placePoint(kind, proj, { lat: t.at[0], lon: t.at[1] })
          const b = placePoint(kind, proj, { lat: t.toward[0], lon: t.toward[1] })
          if (!a || !b) continue
          const d = Math.hypot(b[0] - a[0], b[1] - a[1])
          if (!(d > 0)) continue
          ctx.moveTo(a[0], a[1])
          ctx.lineTo(a[0] + ((b[0] - a[0]) / d) * 5 * ms, a[1] + ((b[1] - a[1]) / d) * 5 * ms)
        }
        ctx.stroke()
        ctx.fillStyle = BAND_COLOR[ring.band] ?? GREYLINE_INK
        // The band's name once, on its first line that is not a closed island; each closed island its own.
        const plain = ring.closedInside.indexOf(false)
        ring.lines.forEach((line, i) => {
          if (!ring.closedInside[i] && i !== plain) return
          const mid = line[Math.floor(line.length / 2)]
          const at = mid ? placePoint(kind, proj, { lat: mid[0], lon: mid[1] }) : null
          if (!at) return
          const name = ring.closedInside[i] ? t('map.mufBands.closed', { band: ring.band }) : ring.band
          noteWords(name, at[0] + 3, at[1] - 3)
          ctx.fillText(name, at[0] + 3, at[1] - 3)
        })
      }
      ctx.globalAlpha = 1
    }

    // REACH FROM HERE: where each band's first hop from the grid lands (features/conditions/reach), in the band's
    // own colour. The outer edge is a solid line carrying the band's name; the skip zone's edge is dashed and
    // carries no words. The key under the map (MapLegend) says what the two lines are.
    if (layers.reach.visible && reachLines.length > 0) {
      ctx.save()
      ctx.globalAlpha = layers.reach.opacity
      ctx.font = `${Math.round(10 * ms)}px ${cssVar('--font-mono') || 'monospace'}`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      const stroke = (lines: [number, number][][]) => {
        ctx.beginPath()
        path({ type: 'MultiLineString', coordinates: lines.map((l) => l.map(([la, lo]) => [lo, la])) })
        ctx.stroke()
      }
      // Each ring's name starts at a bearing of its own (the rings are a third of a turn apart) and moves on
      // along its line, a twelfth of a turn at a time, past any name already placed or the canvas edge. A name
      // with no clear place on its line is left off: on
      // a small map the rings crowd round the grid, and a pile of names there reads as none.
      // Haloed like every other map label (`haloText`), so a band's ink reads on a pale map as on a dark one.
      const placed: { x0: number; y0: number; x1: number; y1: number }[] = []
      const label = (line: [number, number][] | undefined, words: string, turn: number) => {
        if (!line) return
        const tw = ctx.measureText(words).width
        const th = 11 * ms
        for (let k = 0; k < 12; k++) {
          const at1 = (((turn + k / 12) % 1) + 1) % 1
          const p = line[Math.floor(at1 * (line.length - 1))]
          const at = p ? placePoint(kind, proj, { lat: p[0], lon: p[1] }) : null
          if (!at) continue
          const box = { x0: at[0] + 1, y0: at[1] - 3 - th, x1: at[0] + 5 + tw, y1: at[1] - 1 }
          if (box.x0 < 0 || box.y0 < 0 || box.x1 > w || box.y1 > h) continue
          if (placed.some((b) => box.x0 < b.x1 && b.x0 < box.x1 && box.y0 < b.y1 && b.y0 < box.y1)) continue
          placed.push(box)
          haloText(words, at[0] + 3, at[1] - 3)
          return
        }
      }
      for (const [n, ring] of reachLines.entries()) {
        const turn = 1 / 8 + n / 3
        const ink = BAND_COLOR[ring.band] ?? GREYLINE_INK
        ctx.strokeStyle = ink
        ctx.fillStyle = ink
        ctx.lineWidth = 1.8 * ms
        ctx.setLineDash([])
        stroke(ring.outer)
        label(ring.outer[0], ring.band, turn)
        if (ring.skip.length) {
          ctx.strokeStyle = ink // the label's halo borrowed the stroke
          ctx.lineWidth = 1.2 * ms
          ctx.setLineDash([4 * ms, 4 * ms])
          stroke(ring.skip)
          ctx.setLineDash([])
        }
      }
      ctx.restore()
    }

    // Aurora oval (OVATION forecast, labelled with its time on the layer row) — a band of light, denser with the
    // probability, in the colors of the storm now (alertColors `auroraLightInks`).
    // High aurora = degraded high-lat/polar HF paths, so it's both pretty and
    // operationally meaningful. Drawn over the field layers, under spots.
    if (auroraOn && auroraPic) {
      if (auroraLit) layLight('aurora', auroraLit, layers.aurora.opacity)
      // THE EQUATORWARD EDGE: OVATION's own 10 % line, labelled at md and up.
      const lines = auroraPic.mode === 'ovation' ? auroraPic.edge : []
      if (lines.length > 0) {
        ctx.globalAlpha = Math.min(1, layers.aurora.opacity + 0.15)
        ctx.lineWidth = 1.6
        ctx.strokeStyle = inkCss(auroraEdgeInk(stormG))
        ctx.setLineDash([])
        for (const line of lines) {
          ctx.beginPath()
          path({ type: 'LineString', coordinates: line } as unknown as GeoPermissibleObjects)
          ctx.stroke()
        }
        if (ringLabels) edgeLabel(lines, t('map.aurora.edge.label'), inkCss(auroraEdgeInk(stormG)))
      }
      ctx.globalAlpha = 1
    }

    // Proton polar-cap absorption (PCA, D-RAP2) — violet shading over the polar
    // caps during a solar proton event; opacity tracks the 30 MHz absorption
    // (0.5 dB faint → 10 dB+ solid). Quiet sun = zero points = nothing drawn.
    if (layers.pca.visible && capLit) layLight('pca', capLit, layers.pca.opacity)
    // THE CAP'S EDGE — the model's 66° − 1.2·Kp line, dashed violet, "cap edge (approx.)"; only beside
    // the model's own shading and at a measured Kp (capsNow `capPicture`).
    if (layers.pca.visible && capPic?.edge && capPic.points.length > 0) {
      ctx.globalAlpha = Math.min(1, layers.pca.opacity + 0.15)
      ctx.lineWidth = 1.4
      ctx.strokeStyle = inkCss(CAP_EDGE_INK)
      ctx.setLineDash([4, 4])
      for (const ring of capPic.edge) {
        ctx.beginPath()
        path({ type: 'LineString', coordinates: ring } as unknown as GeoPermissibleObjects)
        ctx.stroke()
      }
      ctx.setLineDash([])
      if (ringLabels) edgeLabel(capPic.edge, t('map.pca.edge.label'), inkCss(CAP_EDGE_INK))
      ctx.globalAlpha = 1
    }

    // BAND HEAT — the activity aura layer: kernel-density glow built from the
    // SAME live spots (real evidence, not a model), splatted at 1/3 resolution with
    // radial gradients in each spot's band color and composited additively, so
    // WHERE a band is open reads as a colored aura at a glance. Bands with a
    // detected OPENING pulse (animated by the dedicated 1 s pulse tick). With a focus band
    // only that band's heat draws; spot dots elsewhere also recede (below).
    if (layers.heat.visible && placedSpots.length > 0) {
      const hw = Math.max(1, Math.floor(w / 3))
      const hh = Math.max(1, Math.floor(h / 3))
      const off = heatCanvasRef.current ?? (heatCanvasRef.current = document.createElement('canvas'))
      if (off.width !== hw) off.width = hw
      if (off.height !== hh) off.height = hh
      const octx = off.getContext('2d')
      if (octx) {
        octx.clearRect(0, 0, hw, hh)
        octx.globalCompositeOperation = 'lighter'
        const openBands = new Set((prop?.openings ?? []).map((o) => o.band))
        // Live time, NOT nowMs (the 60 s greyline tick — it froze the sine). The
        // 1 s pulseTick effect forces the redraws that make this animate. The
        // math is shared with the 3-D globe (features/pulse.ts: heatBoost, used
        // per spot below) so 2D↔3D parity is structural.
        for (const { sp, xy } of placedSpots) {
          if (focusBand && sp.band !== focusBand) continue
          const ageMin = sp.ageSecs / 60
          const fade = ageMin < 10 ? 1 : ageMin < 30 ? 0.55 : 0.25
          const boost = heatBoost(openBands.has(sp.band), Date.now())
          const r = (sp.heardMe ? 46 : 34) / 3
          const x = xy[0] / 3
          const y = xy[1] / 3
          const grad = octx.createRadialGradient(x, y, 0, x, y, r)
          const col = sp.heardMe ? GETTING_OUT : bandColor(sp.band)
          grad.addColorStop(0, col)
          grad.addColorStop(1, fadeStop(col))
          octx.globalAlpha = 0.16 * fade * boost * (sp.approx ? 0.6 : 1)
          octx.fillStyle = grad
          octx.beginPath()
          octx.arc(x, y, r, 0, Math.PI * 2)
          octx.fill()
        }
        ctx.globalAlpha = layers.heat.opacity
        ctx.imageSmoothingEnabled = true
        ctx.drawImage(off, 0, 0, w, h)
        ctx.globalAlpha = 1
      }
    }

    // Opening sectors — WHERE and WHAT KIND: for each live opening, a wedge from
    // the QTH toward the opening's mean bearing (±22.5°, the reported octant's
    // width) out to where most of its stations are, colored by propagation mode
    // (tropo amber / Es green / aurora violet / F2 cyan — bandColors.ts). Free on
    // a quiet band: no openings ⇒ nothing draws. Sits under the live-spot dots so
    // the stations that PROVE the opening render on top of its footprint. How far it
    // reaches, what is filled and where its name stands: features/openingWedges, shared
    // with the 3-D globe. The names and arrows are drawn last, once every marker is known.
    // The wedge is an AREA, drawn through `path` like every other area, so the Globe clips it at its
    // horizon. Drawn from its projected corners, an edge behind the planet came out straight
    // through it, on the face.
    const wedges = layers.openings.visible && me ? wedgesOf(prop?.openings) : []
    if (me && wedges.length > 0) {
      const area = (ring: [number, number][]) => {
        ctx.beginPath()
        path({ type: 'Polygon', coordinates: [ring] } as GeoPermissibleObjects)
      }
      ctx.globalAlpha = layers.openings.opacity * 0.16 * sectorPulse(Date.now())
      for (const { ring, color } of wedgeFills(me, wedges)) {
        area(ring)
        ctx.fillStyle = color
        ctx.fill()
      }
      ctx.globalAlpha = layers.openings.opacity * 0.85
      ctx.lineWidth = 1.2
      for (const w of wedges) {
        area(wedgeRing(me, w))
        ctx.strokeStyle = w.color
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }

    // TX/RX path lines — the GridTracker picture: a dashed great circle out to everyone who
    // reported hearing ME, a dotted one out to everyone I decoded. Drawn UNDER the spot and
    // station dots on purpose: the dots are what the operator clicks, so the fan must never
    // sit on top of them.
    //
    // `greatCircle()` + `path()` is the whole geometry, exactly as the selected path below
    // does it: d3-geo reads a two-point LineString as a geodesic and adaptively resamples
    // it, so the same call bends correctly on the globe (clipped at the horizon), stays a
    // true radial on the AEQD beam map, and gets cut at the antimeridian in world view.
    // Nothing here is per-projection.
    if (me && (txLines.length > 0 || rxLines.length > 0)) {
      const drawPaths = (lines: MapPath[], color: string, dash: number[], layerAlpha: number) => {
        if (lines.length === 0) return
        ctx.setLineDash(dash)
        for (const ln of lines) {
          ctx.beginPath()
          path(greatCircle(me, ln.ll))
          // A dark casing under each dash — MARKER_HALO's trick, for a line: the path keeps its
          // exact colour and still reads over the light land and sea, the relief and the greyline.
          ctx.globalAlpha = layerAlpha * 0.45 * ln.fade
          ctx.strokeStyle = MARKER_HALO
          ctx.lineWidth = 2.6
          ctx.stroke()
          ctx.globalAlpha = layerAlpha * 0.75 * ln.fade
          ctx.strokeStyle = color
          ctx.lineWidth = 1.1
          ctx.stroke()
        }
        ctx.setLineDash([])
        ctx.globalAlpha = 1
      }
      drawPaths(rxLines, PATH_RX, PATH_RX_DASH, layers.rxPaths.opacity)
      drawPaths(txLines, GETTING_OUT, PATH_TX_DASH, layers.txPaths.opacity)
    }

    // The end of the line to the station the map follows. A spot or a decode of that station standing there wears
    // the selected look, so the call is written once; with neither, the mark below stands there itself.
    const endAt = station?.ll && (layers.paths.visible || layers.onlyStation.visible) ? placePoint(kind, proj, station.ll) : null
    const atEnd = (call: string, xy: [number, number]) =>
      endAt != null && call.toUpperCase() === station?.call && Math.hypot(xy[0] - endAt[0], xy[1] - endAt[1]) < 8

    // Live spots — the cluster/RBN/PSKR firehose + own decodes, placed by grid or
    // DXCC centroid. Colored by band; green = a station that heard ME ("getting
    // out"); faded by age; centroid-placed (approx) spots dimmer. This is what
    // fills the map with real activity, under the operator's own
    // decode roster + needed/selected stations.
    // Band focus only DIMS when the focused band actually has something to highlight.
    // A modeled-open-but-unheard band (clicked from the band-condition strip / insight
    // feed) has no spots, so dimming everything would black out the map — when there's
    // no match, don't dim (the band still reads "focused" in the rail; the map stays
    // legible). This is what makes those strip/feed clicks not dead.
    const focusHasMatch =
      !!focusBand &&
      (placedSpots.some(({ sp }) => sp.band === focusBand) ||
        placedDxped.some(({ card }) => card.band === focusBand))
    const dimBand = (band: string) =>
      focusBand && focusHasMatch ? (band === focusBand ? 1 : 0.15) : 1
    if (layers.liveSpots.visible) {
      ctx.font = `${Math.round(10 * ms)}px system-ui`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      for (const { sp, xy: p } of placedSpots) {
        // AGE FADE, LIFTED (operator: "brighter"). The ordering is the information — recent
        // asserts more than stale — and it is untouched; only the FLOOR moved (0.6/0.35 →
        // 0.75/0.5), because a 35%-alpha dot the size of a full stop is not "old", it is
        // invisible on a screen read from across the room. The halo below does the rest.
        const fade = spotFade(sp.ageSecs)
        // Band focus: the focused band stays bright; everything else recedes.
        const focusF = dimBand(sp.band)
        const isSel = sp.call === selectedCall || atEnd(sp.call, p)
        const isHover = sp.call === hoverKey
        const spotAlpha =
          isSel || isHover
            ? layers.liveSpots.opacity
            : layers.liveSpots.opacity * fade * (sp.approx ? 0.7 : 1) * focusF
        ctx.globalAlpha = spotAlpha
        // A spot placed by its grid square (not `approx`, the entity's centre) is that square.
        const sq = streetScale && !sp.approx ? squareOfCentre(sp.lat, sp.lon) : null
        if (sq) {
          const ink = isSel ? cssVar('--accent') : sp.heardMe ? GETTING_OUT : bandColor(sp.band)
          drawSquare(sq, ink, spotAlpha, sp.call, isSel || isHover)
          continue
        }
        const r = fit.r((sp.heardMe ? 3.5 : 2.8) * ms)
        marks.push({ x: p[0], y: p[1], r: isSel ? 7 * ms : rarityInk(sp.gridRarity) ? 6.1 * ms : r + (sp.heardMe ? 1.5 : 0.5) * ms * fit.k })
        ctx.beginPath()
        ctx.arc(p[0], p[1], r, 0, Math.PI * 2)
        ctx.fillStyle = sp.heardMe ? GETTING_OUT : bandColor(sp.band)
        ctx.fill()
        // The contrast step that makes a band colour survive whatever it landed on. Drawn on
        // the SAME path as the fill, so the dot keeps its exact radius and hue.
        haloStroke(fit.k)
        // Hover ring: "you're on it — click lands here". Selection gets the
        // louder accent ring + label below.
        if (isHover && !isSel) {
          ctx.beginPath()
          ctx.arc(p[0], p[1], 6 * ms, 0, Math.PI * 2)
          ctx.strokeStyle = cssVar('--text')
          ctx.lineWidth = 1.2 * ms
          ctx.stroke()
        }
        // A CLICKED spot must visibly respond (operator report: clicks looked
        // dead) — accent ring + callsign label, same language as station dots.
        if (isSel) {
          ctx.beginPath()
          ctx.arc(p[0], p[1], 6 * ms, 0, Math.PI * 2)
          ctx.strokeStyle = cssVar('--accent')
          ctx.lineWidth = 2 * ms
          ctx.stroke()
          ctx.fillStyle = cssVar('--accent')
          haloText(sp.call, p[0] + 9 * ms, p[1])
        }
        if (sp.heardMe) {
          ctx.beginPath()
          ctx.arc(p[0], p[1], r + ms * fit.k, 0, Math.PI * 2)
          ctx.strokeStyle = GETTING_OUT
          ctx.lineWidth = ms * fit.k
          ctx.stroke()
        }
        // Rarity ring: a station transmitting FROM a rare/water grid is a
        // hunting moment — the dashed halo makes it pop out of the firehose.
        const rar = rarityInk(sp.gridRarity)
        if (rar) drawRarityRing(ctx, p[0], p[1], 5.5 * ms, rar, ms)
      }
      ctx.globalAlpha = 1
    }

    // The path ribbon: BOTH routes at once to the station the map follows (`station`) — short path
    // solid, long path dashed (the rest of the same great circle) — each in its modelled
    // reliability ink on the band in focus (or the best band now: green open, amber marginal,
    // grey closed; the accent when the engine gave no figure), with the stretches inside the
    // polar cap (aurora violet) and on the grey line (the terminator's gold) drawn over it and a
    // bearing label at the QTH end. The route the SP/LP toggle follows is drawn heavier. A
    // sampled polyline can jump the antimeridian in the world view, so it breaks on a big
    // screen-x jump, and on any point the projection cannot show.
    if (layers.paths.visible) {
      const sll = station?.ll
      if (sll) {
        const rib = ribbonFor(me, sll, stationOutlook, focusBand, scrubHour)
        const inkOf = (i: RibbonInk | null) =>
          i === 'open'
            ? cssVar('--band-open')
            : i === 'marginal'
              ? cssVar('--band-marginal')
              : i === 'closed'
                ? cssVar('--band-closed')
                : cssVar('--accent')
        const polyline = (pts: LatLon[]) => {
          let prevX: number | null = null
          for (const ll of pts) {
            const p = placePoint(kind, proj, ll)
            if (!p) {
              prevX = null
              continue
            }
            if (prevX === null || Math.abs(p[0] - prevX) > w * 0.5) ctx.moveTo(p[0], p[1])
            else ctx.lineTo(p[0], p[1])
            prevX = p[0]
          }
        }
        ctx.font = `${Math.round(10 * ms)}px system-ui`
        ctx.textBaseline = 'middle'
        const qthAt = placePoint(kind, proj, me)
        for (const l of rib.lines) {
          const width = (pathMode === 'lp') === (l.route === 'long') ? 2.5 : 1.5
          ctx.setLineDash(l.route === 'long' ? [5, 4] : [])
          ctx.strokeStyle = inkOf(l.ink)
          ctx.lineWidth = width
          ctx.beginPath()
          polyline(l.points)
          ctx.stroke()
          for (const st of l.stretches) {
            ctx.strokeStyle = cssVar(STRETCH_INK[st.kind])
            ctx.lineWidth = width + 1.5
            ctx.beginPath()
            polyline(st.points)
            ctx.stroke()
          }
          ctx.setLineDash([])
          const at = placePoint(kind, proj, l.labelAt)
          if (at) {
            // A route leaving westward on screen runs its label leftward from the anchor, so the
            // text never lies back over the QTH ring.
            const west = qthAt !== null && at[0] < qthAt[0]
            ctx.textAlign = west ? 'right' : 'left'
            ctx.fillStyle = inkOf(l.ink)
            haloText(l.label, at[0] + (west ? -4 : 4) * ms, at[1] - 6 * ms)
          }
        }
      }
    }

    // Station dots. COLOR-BY (toolbar): "Need" = award need (new DXCC / band /
    // confirm — same palette as roster & decodes), else worked=dim/unworked=one pale "heard";
    // "Signal" = SNR strength heatmap. SIZE always = SNR (redundant CVD-safe
    // channel). AGE-FADE: active=full, idle/stale fade out, so the map shows LIVE
    // activity, not a flat field of identical dots. Needed/selected get a callsign
    // label so the map shows WHO is workable WHERE.
    if (layers.stations.visible) {
      ctx.globalAlpha = layers.stations.opacity
      ctx.font = `${Math.round(10 * ms)}px system-ui`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      const byNeed = colorBy === 'need'
      const calls: { text: string; rank: number; box: Box; x: number; y: number; ink: string; alpha: number; count?: boolean }[] = []
      const points = new Map<string, { x: number; y: number; n: number; r: number; called: boolean }>()
      for (const { s, xy } of placed) {
        const { v, r: baseR } = snrToken(s.snr)
        const need = needByCall.get(s.call.toUpperCase())
        const nc = needColor(need)
        const isSel = s.call === selectedCall || atEnd(s.call, xy)
        const isHover = s.call === hoverKey
        // Recency fade — heard recently pops, going stale fades toward the noise. Floor lifted
        // for the same reason as the spot fade above: still ordered, no longer invisible.
        const ageF = presenceFade(s.presence)
        const ringed = (byNeed && nc) || isSel
        // Needed stations are drawn larger so they pop out of the field.
        const r = byNeed && nc ? fit.r((baseR + 2.5) * ms, true) : fit.r(baseR * ms)
        const gap = 2.5 * ms * Math.max(0.6, fit.k)
        const fill = byNeed ? (nc ?? cssVar(s.worked ? '--text-faint' : '--text-dim')) : cssVar(v)
        // In Need mode, dim worked-and-not-needed so the ones worth working pop.
        const dim = byNeed && s.worked && !nc ? 0.5 : 1
        ctx.globalAlpha = layers.stations.opacity * ageF * dim
        // A decoded station is only ever where its grid square says.
        const sq = streetScale ? locatorBounds(s.grid ?? '') : null
        if (sq) {
          drawSquare(sq, isSel ? cssVar('--accent') : fill, layers.stations.opacity * ageF * dim, s.call, isSel || isHover || !!ringed)
          continue
        }
        marks.push({ x: xy[0], y: xy[1], r: r + (rarityInk(s.gridRarity) ? (ringed ? 5.6 : 3.1) : ringed ? 3.5 : 0.5) * ms })
        ctx.beginPath()
        ctx.arc(xy[0], xy[1], r, 0, Math.PI * 2)
        // "Confirm" is gray, as heard and worked are, so its shape tells it: an open ring with a dark middle.
        const open = byNeed && need === 'Confirm'
        const heard = byNeed && !nc && !s.worked
        ctx.fillStyle = open ? MARKER_HALO : heard && lightMap ? HEARD_ON_LIGHT : fill
        ctx.fill()
        // By day the edge is all that draws the pale dot, so a crowd does not thin it as far.
        haloStroke(heard && lightMap ? Math.max(0.8, fit.k) : fit.k)
        if (open) {
          const lw = Math.max(1.2, 1.6 * ms * fit.k)
          ctx.beginPath()
          ctx.arc(xy[0], xy[1], r - lw / 2, 0, Math.PI * 2)
          ctx.strokeStyle = fill
          ctx.lineWidth = lw
          ctx.stroke()
        }
        ctx.globalAlpha = layers.stations.opacity * ageF
        if (isHover && !ringed) {
          // Hover ring: "you're on it — click lands here".
          ctx.beginPath()
          ctx.arc(xy[0], xy[1], r + gap, 0, Math.PI * 2)
          ctx.strokeStyle = cssVar('--text')
          ctx.lineWidth = 1.2 * ms
          ctx.stroke()
        }
        if (ringed) {
          // bright ring on the valuable / selected ones
          ctx.beginPath()
          ctx.arc(xy[0], xy[1], r + gap, 0, Math.PI * 2)
          ctx.strokeStyle = isSel ? cssVar('--accent') : fill
          ctx.lineWidth = (isSel ? 2 : 1.25) * ms * Math.max(0.7, fit.k)
          ctx.stroke()
          const [x, y] = [xy[0] + r + gap + 1.5 * ms, xy[1]]
          const box = { x0: x - 3 * ms, y0: y - 6 * ms, x1: x + ctx.measureText(s.call).width + 3 * ms, y1: y + 6 * ms }
          calls.push({ text: s.call, rank: isSel ? -1 : markRank(need, s.worked), box, x, y, ink: isSel ? cssVar('--accent') : fill, alpha: layers.stations.opacity * ageF })
        }
        // Rarity ring — a second dashed halo (outside the need ring) for a
        // station in a rare/water-only grid, whatever the color-by mode.
        const rar = rarityInk(s.gridRarity)
        if (rar) drawRarityRing(ctx, xy[0], xy[1], r + (ringed ? 5 : 2.5) * ms, rar, ms)
        const key = `${xy[0]},${xy[1]}`
        const point = points.get(key) ?? { x: xy[0], y: xy[1], n: 0, r: 0, called: false }
        points.set(key, { ...point, n: point.n + 1, r: Math.max(point.r, ringed ? r + gap : r), called: point.called || !!ringed })
      }
      // How many stand on one point, from three up, once a square has room for the number; a call goes before it.
      const callFont = ctx.font
      const countFont = `${Math.round(8.5 * ms)}px system-ui`
      if (degPx >= 12) {
        ctx.font = countFont
        for (const p of points.values()) {
          if (p.n < 3 || !inFrame({ xy: [p.x, p.y] })) continue
          const text = String(p.n)
          // Up and to the right of the mark, and over its call where it has one.
          const [x, y] = [p.x + 0.75 * p.r + 1.5 * ms, p.y - Math.max(0.75 * p.r + 3 * ms, p.called ? 10.5 * ms : 0)]
          const box = { x0: x - ms, y0: y - 4 * ms, x1: x + ctx.measureText(text).width + ms, y1: y + 4 * ms }
          calls.push({ text, rank: 99, box, x, y, ink: cssVar('--text-dim'), alpha: layers.stations.opacity * 0.9, count: true })
        }
      }
      // The calls, over every dot. In a crowd each stands on a plate in its halo's ink: the halo alone is lost in it.
      for (const c of placeCalls(calls)) {
        ctx.font = c.count ? countFont : callFont
        if (fit.crowd > 0 && !c.count) {
          ctx.globalAlpha = c.alpha * 0.72 * fit.crowd
          ctx.fillStyle = labelHalo(c.ink)
          ctx.beginPath()
          ctx.roundRect(c.box.x0, c.box.y0, c.box.x1 - c.box.x0, c.box.y1 - c.box.y0, 3 * ms)
          ctx.fill()
        }
        ctx.globalAlpha = c.alpha
        ctx.fillStyle = c.ink
        haloText(c.text, c.x, c.y)
      }
      ctx.globalAlpha = 1
    }

    // THE STATION ITSELF at the line's end: a ring and its call, the ring dashed where only its country is known.
    if (station?.ll && endAt) {
      const drawn =
        (layers.stations.visible && placed.some((m) => atEnd(m.s.call, m.xy))) ||
        (layers.liveSpots.visible && placedSpots.some((m) => atEnd(m.sp.call, m.xy)))
      const p = drawn ? null : endAt
      const ink = cssVar('--accent')
      const sq = streetScale && !station.approx ? squareOfCentre(station.ll.lat, station.ll.lon) : null
      if (p && sq) drawSquare(sq, ink, 1, station.call, true)
      else if (p) {
        ctx.globalAlpha = 1
        marks.push({ x: p[0], y: p[1], r: 9 * ms })
        ctx.beginPath()
        ctx.arc(p[0], p[1], 3 * ms, 0, Math.PI * 2)
        ctx.fillStyle = ink
        ctx.fill()
        ctx.beginPath()
        ctx.setLineDash(station.approx ? [3 * ms, 3 * ms] : [])
        ctx.arc(p[0], p[1], 8 * ms, 0, Math.PI * 2)
        haloStroke(3)
        ctx.strokeStyle = ink
        ctx.lineWidth = 2 * ms
        ctx.stroke()
        ctx.setLineDash([])
        ctx.font = `600 ${Math.round(11 * ms)}px system-ui`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = ink
        haloText(station.call, p[0] + 11 * ms, p[1])
      }
    }

    // DXpedition markers — placed by bearing+distance, glyph+color by need.
    if (layers.dxped.visible) {
      ctx.font = `${Math.round(13 * ms)}px system-ui`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const { card, xy: p } of placedDxped) {
        const nm = needMeta(card.need)
        // Same band-focus rule as the spot dots — a 15 m dxped glyph must recede
        // when the operator focuses 20 m, or the focus reads as broken.
        ctx.globalAlpha = dimBand(card.band)
        ctx.fillStyle = cssVar(nm.cssVar)
        marks.push({ x: p[0], y: p[1], r: 8 * ms })
        haloText(nm.glyph, p[0], p[1])
      }
      ctx.globalAlpha = 1
    }

    // Parks on the air. A triangle rather than a dot, so an activator never reads as
    // one more spot in the firehose: these are stations you go and work, at a fixed
    // place, and the shape is the difference at a glance. A park never logged before
    // is filled and accented; one already in the log is a hollow outline, so "what's
    // new" is readable without a legend.
    if (layers.ota.visible) {
      const accent = cssVar('--accent')
      const faint = cssVar('--text-faint')
      for (const { sp, xy: p } of placedOta) {
        // Same band-focus rule as the spot dots and dxped glyphs.
        const band = bandLabelForMhz(sp.freqMhz)
        const parkAlpha = (band ? dimBand(band) : 1) * layers.ota.opacity
        ctx.globalAlpha = parkAlpha
        // A park the feed gave no coordinates for was placed by its grid square: draw that square.
        // A park with its own coordinates keeps its pin.
        const sq = streetScale && sp.approx ? squareOfCentre(sp.lat, sp.lon) : null
        if (sq) {
          drawSquare(sq, sp.newRef ? accent : faint, parkAlpha, sp.activator, sp.activator === hoverKey)
          continue
        }
        marks.push({ x: p[0], y: p[1], r: 6.3 * ms })
        ctx.beginPath()
        ctx.moveTo(p[0], p[1] - 5 * ms)
        ctx.lineTo(p[0] + 4.5 * ms, p[1] + 3.5 * ms)
        ctx.lineTo(p[0] - 4.5 * ms, p[1] + 3.5 * ms)
        ctx.closePath()
        if (sp.newRef) {
          ctx.fillStyle = accent
          ctx.fill()
          haloStroke(1)
        } else {
          // A hollow park is the one marker whose whole signal IS its outline, so it gets the
          // halo UNDER its own stroke (drawn wider first) rather than over it.
          haloStroke(3)
          ctx.strokeStyle = faint
          ctx.lineWidth = 1.2 * ms
          ctx.stroke()
        }
      }
      // Your parks: a diamond, so one is never read as an activator to go and work. A park you
      // have activated is a small outline; the one you are activating now is filled, larger and
      // named, so "where am I on the air from" reads at a glance.
      const good = cssVar('--state-good')
      for (const { park, xy: p } of placedMyParks) {
        const r = (park.activating ? 6.5 : 4) * ms
        marks.push({ x: p[0], y: p[1], r: r + 1.5 * ms })
        ctx.globalAlpha = layers.ota.opacity
        ctx.beginPath()
        ctx.moveTo(p[0], p[1] - r)
        ctx.lineTo(p[0] + r, p[1])
        ctx.lineTo(p[0], p[1] + r)
        ctx.lineTo(p[0] - r, p[1])
        ctx.closePath()
        if (park.activating) {
          ctx.fillStyle = good
          ctx.fill()
          haloStroke(1)
          ctx.font = `600 ${Math.round(11 * ms)}px system-ui`
          ctx.textAlign = 'center'
          ctx.fillStyle = good
          haloText(park.reference, p[0], p[1] - r - 4 * ms)
        } else {
          haloStroke(3)
          ctx.strokeStyle = good
          ctx.lineWidth = 1.2 * ms
          ctx.stroke()
        }
      }
      ctx.globalAlpha = 1
    }

    // YOUR OWN STATION and THE OPENINGS' NAMES (features/ownStationTag, features/openingWedges), last, so that they know
    // what else is on the map. Every marker keeps its place and stays uncovered; the callsign tag moves, off the wedges
    // where a side is, and the names keep clear of the panels, each other and that tag.
    const k = ms * textScale
    const sight: WedgeView = {
      w,
      h,
      at: (ll) => placePoint(kind, proj, ll),
      under: (x, y) => {
        const p = proj.invert?.([x, y])
        if (!p || !Number.isFinite(p[0]) || !(Math.abs(p[1]) <= 90)) return null
        // Off the world d3 still answers: past a pole, or with a place that is drawn somewhere else.
        const ll = { lat: p[1], lon: p[0] }
        const back = placePoint(kind, proj, ll)
        return back && Math.hypot(back[0] - x, back[1] - y) < 1 ? ll : null
      },
    }
    const patches = me && wedges.length > 0 ? wedgePatches(me, wedges, sight, panels) : undefined
    const text = (myCall.trim() || myGrid).toUpperCase()
    let own: OwnTag | null = null
    if (c) {
      ctx.font = ownTagFont(k)
      own = placeOwnTag({
        at: c,
        size: ownTagSize(ctx.measureText(text).width, k),
        map: { w, h },
        s: ms,
        marks,
        panels,
        words,
        letters: cache.letters,
        onWedge: patches && mostCovered(patches),
        last: tagSpotRef.current,
      })
      tagSpotRef.current = own?.tag?.spot ?? null
    }
    const last = wedgeTagsRef.current?.tags
    wedgeTagsRef.current = null
    if (me && patches) {
      const tags = placeWedgeTags(me, wedges, sight, {
        size: (wedge) => wedgeTagSize(ctx, wedge, k),
        s: ms,
        panels,
        keep: own ? ownTagKeep(own, ms) : [],
        marks,
        words,
        last,
        patches,
      })
      // Solid at any strength of the layer: a name that lets the map through is hard to read.
      drawWedgeTags(ctx, tags, { s: ms, k, ink: cssVar('--text', '#e7edf6'), paper: cssVar('--bg', '#0b111a') })
      wedgeTagsRef.current = { tags, view: sight }
    }
    if (own) drawOwnTag(ctx, own, text, { s: ms, k, ink: cssVar('--text', '#e7edf6'), paper: cssVar('--bg', '#0b111a') })
    // At street scale the station is its own grid square: a ring would name a street.
    if (showQth && streetScale) {
      const b = locatorBounds(myGrid)
      if (b) drawSquare(b, cssVar('--accent'), 0.9, myStation, true)
    }
    // theme and the colour roles are draw dependencies so colors refresh when either changes (the
    // cssVar memo is emptied at the top of this effect).
    void theme
    void colourRoles
  }, [me, myQth, myGrid, myCall, myStation, panels, textScale, showQth, kind, streetView, streetScale, devScale, markerScale, colorBy, pathMode, outlook, view, size, layers, mufRingLines, reachLines, beamAz, placed, placedSpots, placedDxped, txLines, rxLines, mufStations, auroraLit, auroraOn, auroraPic, stormG, pca, capPic, capLit, cqzones, sats, reliefReady, basemapRev, prop, station, stationOutlook, selectedCall, needByCall, theme, colourRoles, paintStyle, stylePalette, nowMs, skyMs, scrubHour, focusBand, pulseTick, xrayEff, flareActive, flarePulsing, flareHafNow, flareFoot, flareRings, ringLabels, hoverKey, focusSat, placedMyParks, coverageDim, coverageGridGeo, workedZones, aprs, aprsMarks, aprsRings, aprsAges, canvasRev, units, selectedAprs, aprsFadeAfterMin, aprsTtlMin, satFav, satChaseRev, aprsTracks, aprsTrailMin, aprsLabels, followAt, focusLL, selectedAprs ? aprsRoster : null])

  // THE SUN + RADIATING ENERGY — the flare layer's animated half, on its own
  // transparent canvas at ~20 fps, mounted ONLY while a flare is active and the
  // layer is on (a quiet sun costs nothing; the canvas doesn't exist). Globe: a
  // sun disc hangs in space off the limb in the TRUE subsolar direction,
  // streaming dashed rays onto the sunlit face; when the subsolar point rotates
  // behind the planet only a warm corona peeks around the limb. World/AEQD: the
  // sun sits AT the subsolar point with rotating spokes.
  // Stream/pulse speed ∝ R-scale — movement IS the intensity readout.
  const flareOpacity = layers.flare.opacity
  useEffect(() => {
    const fx = fxRef.current
    const { w, h } = size
    if (!fx || !me || w === 0 || h === 0 || !flarePulsing || !xrayEff) return
    // devScale, not devicePixelRatio — the fx overlay sits exactly on the base canvas, so a
    // different backing-store scale would make the sun soft where the map is sharp.
    const dpr = devScale
    // Same guard as the main canvas above: a full-window bitmap (~20 MB at 3440x1440)
    // was thrown away on every view change (each drag/zoom commit re-runs this effect).
    // Safe to skip the reallocation here because the rAF loop below clearRect()s every
    // frame — nothing relies on the resize to blank the overlay.
    const devW = Math.round(w * dpr)
    const devH = Math.round(h * dpr)
    if (fx.width !== devW || fx.height !== devH) {
      fx.width = devW
      fx.height = devH
    }
    const fctx = fx.getContext('2d')
    if (!fctx) return
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const proj = projectionFor(w, h)
    if (!proj) return
    const [gcx, gcy] = proj.translate()
    const gR = proj.scale()
    const r = Math.max(1, flareRScale(xrayEff))
    const period = flarePulsePeriodMs(r)
    const dashSpeed = 40 + 45 * r // px/s the ray dashes stream at
    const KM_PER_DEG = 111.195

    const sunDisc = (x: number, y: number, coreR: number, glowR: number, alpha: number) => {
      const g = fctx.createRadialGradient(x, y, 0, x, y, glowR)
      g.addColorStop(0, SUN_CORE)
      g.addColorStop(0.3, SUN_GLOW)
      g.addColorStop(1, SUN_FADE)
      fctx.globalAlpha = alpha
      fctx.fillStyle = g
      fctx.beginPath()
      fctx.arc(x, y, glowR, 0, Math.PI * 2)
      fctx.fill()
      fctx.globalAlpha = Math.min(1, alpha * 1.3)
      fctx.fillStyle = SUN_CORE
      fctx.beginPath()
      fctx.arc(x, y, coreR, 0, Math.PI * 2)
      fctx.fill()
    }

    let raf = 0
    let last = 0
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw)
      if (t - last < 48 || document.hidden) return // ~20 fps, idle when hidden
      last = t
      fctx.clearRect(0, 0, w, h)
      const nowWall = Date.now()
      const ss = subsolarPoint(nowWall)
      const pulse = 0.75 + 0.25 * Math.sin((nowWall * 2 * Math.PI) / period)

      if (kind === 'globe') {
        // Where is the sun relative to the visible hemisphere? The view center is
        // the inverse of the d3 rotation; the subsolar point sits at central
        // angle δ from it, along screen direction (sin β, −cos β) (no roll).
        const rot = view.rotate ?? [-me.lon, -me.lat]
        const center = { lat: -rot[1], lon: -rot[0] }
        const deltaDeg = haversineKm(center, ss) / KM_PER_DEG
        const beta = (bearingDeg(center, ss) * Math.PI) / 180
        const dirX = Math.sin(beta)
        const dirY = -Math.cos(beta)
        if (deltaDeg < 90) {
          // Sunlit face toward us: sun in space off the limb, rays converging on
          // the subsolar point (D-RAP's subsolar-centered stylization).
          const sinD = Math.sin((deltaDeg * Math.PI) / 180)
          const pss: [number, number] = [gcx + dirX * gR * sinD, gcy + dirY * gR * sinD]
          const sunP: [number, number] = [gcx + dirX * gR * 1.32, gcy + dirY * gR * 1.32]
          const perpX = -dirY
          const perpY = dirX
          const sunCore = gR * 0.055
          fctx.setLineDash([6, 10])
          fctx.lineDashOffset = -(((nowWall / 1000) * dashSpeed) % 16)
          const RAYS = 7
          for (let i = 0; i < RAYS; i++) {
            const u = (i / (RAYS - 1)) * 2 - 1 // −1 … +1 across the fan
            let txx = pss[0] + perpX * u * gR * 0.45
            let tyy = pss[1] + perpY * u * gR * 0.45
            const ddx = txx - gcx
            const ddy = tyy - gcy
            const dd = Math.hypot(ddx, ddy)
            if (dd > gR * 0.95) {
              // keep every ray landing ON the disc
              txx = gcx + (ddx / dd) * gR * 0.95
              tyy = gcy + (ddy / dd) * gR * 0.95
            }
            const rdx = txx - sunP[0]
            const rdy = tyy - sunP[1]
            const rlen = Math.hypot(rdx, rdy) || 1
            const sx = sunP[0] + (rdx / rlen) * sunCore * 2.2
            const sy = sunP[1] + (rdy / rlen) * sunCore * 2.2
            const g = fctx.createLinearGradient(sx, sy, txx, tyy)
            g.addColorStop(0, 'rgba(255, 235, 180, 0.9)')
            g.addColorStop(1, 'rgba(255, 150, 60, 0)')
            fctx.strokeStyle = g
            fctx.lineWidth = u === 0 ? 2.2 : 1.4
            fctx.globalAlpha = (0.3 + 0.4 * pulse) * flareOpacity
            fctx.beginPath()
            fctx.moveTo(sx, sy)
            fctx.lineTo(txx, tyy)
            fctx.stroke()
          }
          fctx.setLineDash([])
          sunDisc(sunP[0], sunP[1], sunCore, gR * (0.16 + 0.03 * pulse), 0.9 * flareOpacity)
        } else {
          // Subsolar side faces away: the sun hides behind the planet — draw only
          // a corona peeking around the limb (clipped OUTSIDE the sphere).
          const fade = Math.max(0, Math.min(1, (170 - deltaDeg) / 80))
          if (fade > 0) {
            fctx.save()
            fctx.beginPath()
            fctx.rect(0, 0, w, h)
            fctx.arc(gcx, gcy, gR, 0, Math.PI * 2, true)
            fctx.clip('evenodd')
            const lx = gcx + dirX * gR
            const ly = gcy + dirY * gR
            const g = fctx.createRadialGradient(lx, ly, 0, lx, ly, gR * 0.5)
            g.addColorStop(0, SUN_GLOW)
            g.addColorStop(1, SUN_FADE)
            fctx.globalAlpha = (0.3 + 0.35 * pulse) * fade * flareOpacity
            fctx.fillStyle = g
            fctx.beginPath()
            fctx.arc(lx, ly, gR * 0.5, 0, Math.PI * 2)
            fctx.fill()
            fctx.restore()
          }
        }
      } else {
        // Flat maps have no "space" to hang a sun in: it sits at its true
        // subsolar position with rotating, pulsing spokes.
        const pss = project(proj, ss)
        if (pss) {
          const rs = Math.max(10, Math.min(w, h) * 0.05)
          const spin = (nowWall / 1000) * (0.25 + 0.15 * r)
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2 + spin
            const inner = rs * 0.75
            const outer = rs * (1.7 + 0.45 * pulse + (i % 2) * 0.25)
            const ix = pss[0] + Math.cos(a) * inner
            const iy = pss[1] + Math.sin(a) * inner
            const ox = pss[0] + Math.cos(a) * outer
            const oy = pss[1] + Math.sin(a) * outer
            const g = fctx.createLinearGradient(ix, iy, ox, oy)
            g.addColorStop(0, 'rgba(255, 225, 150, 0.8)')
            g.addColorStop(1, SUN_FADE)
            fctx.strokeStyle = g
            fctx.lineWidth = 1.6
            fctx.globalAlpha = (0.35 + 0.35 * pulse) * flareOpacity
            fctx.beginPath()
            fctx.moveTo(ix, iy)
            fctx.lineTo(ox, oy)
            fctx.stroke()
          }
          sunDisc(pss[0], pss[1], rs * 0.3, rs * (0.9 + 0.12 * pulse), 0.85 * flareOpacity)
        }
      }
      fctx.globalAlpha = 1
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [me, kind, view, streetView, size, devScale, flarePulsing, xrayEff, flareOpacity])

  // ⭐ THE HOVER CARD IS PLACED IMPERATIVELY, IN A LAYOUT EFFECT, and that is the point: the
  // clamping and edge-flipping in `placeHoverCard` need the card's MEASURED size, which does not
  // exist until it is in the document. A layout effect runs after the DOM is written and before
  // the browser paints, so the corrected position is the FIRST thing painted — routing it back
  // through state would render the card at the uncorrected spot for one frame, which is a visible
  // jump every time the pointer enters a marker near an edge. The JSX below seeds the same
  // function with a zero size (its flips then simply do not fire) so the pre-measurement position
  // is already the right one everywhere except at an edge.
  const hoverRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = hoverRef.current
    if (!el || !hover) return
    const { left, top } = placeHoverCard({
      ax: hover.x,
      ay: hover.y,
      cw: el.offsetWidth,
      ch: el.offsetHeight,
      vw: size.w,
      vh: size.h,
      clear: 10 * markerScale,
    })
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [hover, size.w, size.h, markerScale])

  const rosterCounts = useMemo(
    () => ({
      located: stations.filter((s) => !!s.grid && gridToLatLon(s.grid) != null).length,
      // Counted before the calls the green lines already carry are left out: those are drawn too.
      rxPaths: rxPaths(stations, []).length,
    }),
    [stations],
  )
  // The ionosonde feed always has sounders in it: an empty list is one that did not answer.
  const sondes = !!muf?.length
  // WHY EACH LAYER THAT IS ON DRAWS NOTHING (features/layerNotes), on its row here and in a board bar's Layers menu.
  const notes: LayerNotes = embedded
    ? {}
    : layerNotes((Object.keys(picks) as LayerKey[]).filter((k) => (k === 'aurora' ? auroraOn : picks[k].visible)), {
        kind,
        station,
        only: picks.onlyStation.visible,
        ...rosterCounts,
        ...propFacts(prop, txLines.length),
        // No flux read (none yet, too old, or no network) is not a quiet sun.
        flare: flareActive || (flareFlux == null ? null : false),
        muf: sondes ? mufStations.length : null,
        mufBands: sondes ? mufRingLines.length : null,
        reach: sondes ? reachLines.length : null,
        ota: ota || otaKnown ? otaSpots.length + myParks.length : null,
        sats: sats === undefined ? null : (sats?.birds.length ?? 0),
        beam: beamAz === undefined ? null : beamAz != null,
        coverage: (coverageDim === 'zones' ? workedZones : workedGrids)?.size ?? null,
        cap: pca === null ? 'none' : capPic,
        aurora: auroraOval == null ? null : auroraPic,
      })
  const notesKey = JSON.stringify(notes)
  useEffect(() => onLayerNotes?.(JSON.parse(notesKey) as LayerNotes), [notesKey, onLayerNotes])
  if (!me) {
    return (
      <div className="map-view">
        {!embedded && (
          <div className="map-toolbar">
            <span className="map-center">{t('map.from.none')}</span>
          </div>
        )}
        <StateBlock kind="empty" title={t('map.empty.title')} detail={t('map.empty.detail')} />
        {/* The APRS card still opens for a station picked in the list (one without a position). */}
        {embedded?.aprs && aprsOverlay}
      </div>
    )
  }

  // Nearest interactive feature to a screen point. Priority: decoded stations
  // (richest data), then DXpedition markers, then live spots — so overlapping
  // pixels resolve to the most actionable thing. Each respects its layer toggle.
  // Ionosonde MUF diamonds come LAST and are hover-info only (a measurement,
  // not a station) — without a tooltip they read as "dots that won't click".
  //
  // ⭐ EVERY HIT CARRIES ITS MARKER'S SCREEN POSITION (`x`/`y`). The hover card is anchored to
  // THAT, never to the cursor: within one target the card is then perfectly still, and it moves
  // exactly once when the pointer crosses to another marker. Following the cursor made a card
  // sized for distance reading swim around under the pointer, which reads as flicker.
  type MapHitAt = { d: number; x: number; y: number }
  type MapHit = MapHitAt &
    (
      | { kind: 'station'; s: Station; ll: LatLon }
      | { kind: 'dxped'; card: WorkableCard }
      | { kind: 'spot'; sp: MapSpot }
      | { kind: 'sat'; name: string; norad?: number | null; chased: boolean }
      | { kind: 'aprs'; name: string }
      | { kind: 'aprsGroup'; id: string; n: number }
      | { kind: 'ota'; sp: OtaMapSpot }
      | { kind: 'muf'; muf: number }
      | { kind: 'sun' }
    )
  // Hit targets grow with the markers (`markerScale`): a 1.9x dot inside a fixed 10 px target
  // would be a marker you can see but not reliably click, which is the complaint backwards.
  const hitR = 10 * markerScale
  const hitTest = (mx: number, my: number): MapHit | null => {
    if (layers.stations.visible) {
      let best: MapHit | null = null
      for (const { s, ll, xy } of placed) {
        const d = Math.hypot(xy[0] - mx, xy[1] - my)
        // Of several on one point, the last: the one drawn on top.
        if (d < hitR && (!best || d <= best.d))
          best = { kind: 'station', d, x: xy[0], y: xy[1], s, ll }
      }
      if (best) return best
    }
    if (layers.dxped.visible) {
      let best: MapHit | null = null
      for (const { card, xy } of placedDxped) {
        const d = Math.hypot(xy[0] - mx, xy[1] - my)
        if (d < hitR && (!best || d < best.d))
          best = { kind: 'dxped', d, x: xy[0], y: xy[1], card }
      }
      if (best) return best
    }
    // Parks before the spot firehose: an activator is a deliberate target, and the
    // triangle is drawn over the dots, so the hit order has to agree with the paint
    // order or the top marker would not be the one you get.
    if (layers.ota.visible) {
      let best: MapHit | null = null
      for (const { sp, xy } of placedOta) {
        const d = Math.hypot(xy[0] - mx, xy[1] - my)
        if (d < hitR && (!best || d < best.d)) best = { kind: 'ota', d, x: xy[0], y: xy[1], sp }
      }
      if (best) return best
    }
    if (layers.liveSpots.visible) {
      let best: MapHit | null = null
      for (const { sp, xy } of placedSpots) {
        const d = Math.hypot(xy[0] - mx, xy[1] - my)
        // Generous 10 px target on a ~3 px dot — small dots were genuinely
        // hard to hit (operator report). Of several on one point, the last: the one drawn on top.
        if (d < hitR && (!best || d <= best.d)) best = { kind: 'spot', d, x: xy[0], y: xy[1], sp }
      }
      if (best) return best
    }
    if (layers.aprs.visible) {
      let best: MapHit | null = null
      for (const { a, x, y } of aprsMarks.stations) {
        const d = Math.hypot(x - mx, y - my)
        if (d < hitR && (!best || d < best.d)) best = { kind: 'aprs', d, x, y, name: a.call }
      }
      for (const g of aprsMarks.groups) {
        const d = Math.hypot(g.x - mx, g.y - my)
        if (d < g.r + 2 * markerScale && (!best || d < best.d)) best = { kind: 'aprsGroup', d, x: g.x, y: g.y, id: g.id, n: g.keys.length }
      }
      if (best) return best
    }
    if (layers.sats.visible) {
      // Sat icons span ~10 px with panels — 12 px target, same generosity as dots.
      let best: MapHit | null = null
      for (const { name, norad, x, y, chased } of placedSatsRef.current) {
        const d = Math.hypot(x - mx, y - my)
        if (d < 1.2 * hitR && (!best || d < best.d))
          best = { kind: 'sat', d, x, y, name, norad, chased }
      }
      if (best) return best
    }
    const mufProj = layers.muf.visible && size.w > 0 ? projectionFor(size.w, size.h) : null
    if (mufProj) {
      const proj = mufProj
      let best: MapHit | null = null
      for (const s of mufStations) {
        const p = placePoint(kind, proj, { lat: s.lat, lon: s.lon })
        if (!p) continue
        const d = Math.hypot(p[0] - mx, p[1] - my)
        if (d < 0.9 * hitR && (!best || d < best.d))
          best = { kind: 'muf', d, x: p[0], y: p[1], muf: s.muf }
      }
      if (best) return best
    }
    // The sun disc: its hover carries the X-ray class it is warmed by and NOAA's active regions (info
    // only, like a sonde). Not on a scrubbed or replayed sky (another hour's sun) and not for the
    // simulated Preview flux.
    if (layers.sunMoon.visible && !skyScrubbed && !flarePreview && size.w > 0) {
      const proj = projectionFor(size.w, size.h)
      const ss = subsolarPoint(nowMs)
      const p = proj && inView(kind, proj, ss) ? project(proj, ss) : null
      if (p) {
        const d = Math.hypot(p[0] - mx, p[1] - my)
        if (d < 1.4 * hitR) return { kind: 'sun', d, x: p[0], y: p[1] }
      }
    }
    return null
  }
  /** A DXpedition's announced modes → the work-routing mode: single-class CW →
   * 'CW', single-class voice → 'SSB'; mixed/unannounced → null (digital default).
   * A CW-only operation must open the CW cockpit, not the FT8 default. */
  const dxpedWorkMode = (modes?: string[]): string | null => {
    if (!modes || modes.length === 0) return null
    const classes = new Set(modes.map((m) => modeClassOf(m)))
    if (classes.size === 1) {
      if (classes.has('CW')) return 'CW'
      if (classes.has('Phone')) return 'SSB'
    }
    return null
  }
  const workHint = onWorkSpot ? t('map.hover.workHint') : ''
  /** Tooltip line for any map hit — who/where/what, plus the work gesture hint. */
  const hitText = (hit: MapHit): string => {
    if (hit.kind === 'station') {
      const s = hit.s
      const brg = bearingDeg(me, hit.ll)
      const mag = magneticDeg(brg, declination)
      return `${s.call} · ${s.country ? s.country + ' · ' : ''}${s.grid} · ${s.snr} dB · ${brg}°T${mag != null ? ` (${mag}°M)` : ''} ${fmtDistanceKm(haversineKm(me, hit.ll), units)}`
    }
    if (hit.kind === 'dxped') {
      const c = hit.card
      // Same shape as the station tooltip above: entity, then the heading. Without
      // it, hovering two pins on one map gave a bearing for one and not the other.
      const az = backendAzimuth(c.bearingDeg, c.distanceKm)
      const line = t('map.hover.dxped', {
        call: c.call,
        entity: c.entity,
        az: az ? ` · ${azimuthLabel(az)}` : '',
        need: c.need,
        band: c.band,
        likelihood: c.likelihood,
      })
      return `${line}${c.liveConfirmed ? t('map.hover.liveConfirmed') : ''}${workHint}`
    }
    if (hit.kind === 'ota') {
      const sp = hit.sp
      // Reference first: a hunter logs the PARK, and the reference is what goes in
      // the log. `approx` is stated rather than hidden — a grid-placed park is a
      // 4 km square, and a marker that claims more precision than it has is a lie.
      return t('map.hover.ota', {
        activator: sp.activator,
        reference: sp.reference,
        name: sp.name ? ` · ${sp.name}` : '',
        freq: sp.freqMhz.toFixed(3),
        mode: sp.mode || '?',
        badge: sp.newRef ? t('map.hover.ota.new') : '',
        approx: sp.approx ? t('map.hover.ota.approx') : '',
      })
    }
    if (hit.kind === 'muf') {
      return t('map.hover.muf', { muf: hit.muf.toFixed(1) })
    }
    if (hit.kind === 'sun') {
      // The class with the GOES sample's own time: the fast lane's, else the snapshot's.
      const at = noaaNow?.xrayAt ?? prop?.spaceWx?.xrayAt ?? null
      const xline =
        xrayEff != null && at != null
          ? t('map.hover.sun', { cls: flareClass(xrayEff), time: zoneStamp(at) })
          : t('map.hover.sun.none')
      // NOAA's active regions, with the day they are from — only while the list is held.
      const shown = regionsShown(solarRegions, nowMs)
      if (shown == null || solarRegions?.observedDay == null) return xline
      const day = regionsDayLabel(solarRegions.observedDay)
      return `${xline}\n${
        shown.length > 0
          ? t('map.hover.sunRegions', { day, list: shown.map(regionWithLimb).join(', ') })
          : t('map.sun.regions.empty', { day })
      }`
    }
    if (hit.kind === 'aprsGroup') return aprsMarks.lists.has(hit.id) ? t('aprs.map.group.hoverList', { count: hit.n }) : t('aprs.map.group.hover', { count: hit.n })
    if (hit.kind === 'aprs') {
      const a = aprs?.find((x) => x.call === hit.name)
      if (!a) return hit.name
      const nowSec = aprsNowSec ?? Date.now() / 1000
      const when = agoWords(a.lastHeardUnix, nowSec)
      const moving =
        a.speedKnots != null && a.speedKnots > 1
          ? ` · ${Math.round(a.speedKnots)} kn${a.courseDeg != null ? ` @ ${Math.round(a.courseDeg)}°` : ''}`
          : ''
      // Say how it reached us before saying anything else about it — "heard" and "reported" are
      // different claims, and the tooltip should not blur them.
      const how = howWords(a)
      const way = wayWords(a, nowSec)
      const via = way === ` · ${how}` ? '' : way
      const sym = resolveSymbol(a.symbolTable, a.symbolCode)
      const what = sym.known ? ` · ${sym.label}${sym.overlay ? ` (${sym.overlay})` : ''}` : ''
      return t('map.hover.aprs', {
        call: a.call,
        what,
        how,
        when,
        via,
        moving,
        note: a.text ? ` — ${a.text}` : '',
      })
    }
    if (hit.kind === 'sat') {
      return satTooltip(hit.name, hit.chased, sats ?? null, Date.now() / 1000, !!onSelectSat, units)
    }
    return `${spotTooltip(hit.sp)}${workHint}`
  }
  // Drag = spin the Globe / pan the flat maps; a press that doesn't travel = a
  // click (select a station). Wheel zooms (the native listener, below).
  const hitCall = (hit: MapHit | null): string | null =>
    hit
      ? hit.kind === 'station'
        ? hit.s.call
        : hit.kind === 'dxped'
          ? hit.card.call
          : hit.kind === 'spot'
            ? hit.sp.call
            : hit.kind === 'sat'
              ? hit.name // drives the hover ring around the icon
              : hit.kind === 'aprs'
                ? hit.name
                : null // muf diamonds: info-only, no ring
      : null
  /** Pointer event → CANVAS LAYOUT coords (the space dots are projected in).
   * The app's UI scale (`.app { zoom: var(--ui-zoom) }`) makes visual px ≠
   * layout px: clientX/getBoundingClientRect are VISUAL, while size/clientWidth
   * (and therefore every projected dot) are LAYOUT — comparing them raw put the
   * hit up to (zoom−1)·distance away from the cursor (the operator's
   * "half an inch off" report). The rect ratio undoes any zoom/transform. */
  const canvasXY = (e: { clientX: number; clientY: number }): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const sx = rect.width > 0 ? size.w / rect.width : 1
    const sy = rect.height > 0 ? size.h / rect.height : 1
    return [(e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy]
  }
  /** Visual→layout scale for drag DELTAS (so pan speed tracks the cursor 1:1
   * under UI zoom too). */
  const dragScale = (): number => {
    const rect = canvasRef.current?.getBoundingClientRect()
    return rect && rect.width > 0 ? size.w / rect.width : 1
  }
  const onPointerDown = (e: React.PointerEvent) => {
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    dragRef.current = { x: e.clientX, y: e.clientY, base: view, moved: false }
  }
  /** The pointer resting at (mx, my), canvas layout px: the hover card and ring. */
  const hoverAt = (mx: number, my: number) => {
    const hit = hitTest(mx, my)
    // Nothing smaller there: the opening wedges, or the name of one.
    const on = wedgeTagsRef.current
    const wedge = !hit && me && on ? wedgeHoverAt(me, on.tags, on.view, mx, my, units) : null
    // ANCHOR ON THE MARKER, NOT THE CURSOR (see MapHit) — and bail out of the state update
    // when nothing about the card changed, so crossing a hit target costs zero renders
    // instead of one per mousemove. Together those are what make the card hold still.
    setHover((prev) => {
      // A wedge is an area with no point to hold to: its card follows the pointer in steps.
      if (wedge != null) return prev?.text === wedge && Math.hypot(prev.x - mx, prev.y - my) < 40 ? prev : { x: mx, y: my, text: wedge, info: true }
      if (!hit) return null
      const next = { x: hit.x, y: hit.y, text: hitText(hit), info: hit.kind === 'muf' || hit.kind === 'sun' }
      return prev && prev.x === next.x && prev.y === next.y && prev.text === next.text && prev.info === next.info
        ? prev
        : next
    })
    setHoverKey(hitCall(hit)) // state only changes on target enter/leave
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) {
      const [mx, my] = canvasXY(e)
      hoverAt(mx, my)
      return
    }
    const s = dragScale()
    const dx = (e.clientX - d.x) * s
    const dy = (e.clientY - d.y) * s
    // A human click wobbles a few px — 6 px of true distance before a press
    // counts as a drag (the old 3 px Manhattan gate ate clicks as micro-spins).
    if (!d.moved && Math.hypot(dx, dy) > 6) {
      d.moved = true
      setDragging(true)
    }
    if (!d.moved) return
    aprsFitted.current = true
    setHover(null)
    setHoverKey(null)
    if (kind === 'globe') {
      const k = 0.32 / (d.base.zoom || 1) // deg per px, slower when zoomed in
      const base = d.base.rotate ?? (focusLL ? [-focusLL.lon, -focusLL.lat] : [0, 0])
      const rot: [number, number] = [base[0] + dx * k, Math.max(-90, Math.min(90, base[1] - dy * k))]
      setView({ ...d.base, rotate: rot })
    } else {
      setView({ ...d.base, panX: d.base.panX + dx, panY: d.base.panY + dy })
    }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current
    dragRef.current = null
    setDragging(false)
    if (d && !d.moved) {
      const [mx, my] = canvasXY(e)
      clickAt(mx, my, e.clientX, e.clientY)
    }
  }
  /** A click (a press that did not travel) at (mx, my), canvas layout px; (cx, cy) is where it
   *  happened for telling the second click of a double-click. */
  const clickAt = (mx: number, my: number, cx: number, cy: number) => {
    // The 2nd click of a double-click must NOT toggle the selection made by the
    // 1st (select→deselect churn right before the work gesture fires). Single
    // clicks stay instant; only a rapid same-spot re-click is swallowed.
    const now = performance.now()
    const lu = lastUpRef.current
    lastUpRef.current = { t: now, x: cx, y: cy }
    if (lu && now - lu.t < 350 && Math.hypot(cx - lu.x, cy - lu.y) < 6) {
      return
    }
    const hit = hitTest(mx, my)
    if (hit?.kind === 'aprsGroup') {
      setHover(null)
      pressGroup(hit.id)
      return
    }
    if (hit?.kind === 'aprs') {
      // Selecting on the map selects in the list, and vice versa — one
      // selection, two views of it. No defer: nothing unmounts on an APRS
      // select, so the click can land immediately.
      onSelectAprs?.(hit.name)
      return
    }
    if (hit?.kind === 'sat') {
      // A sat click opens the bird's passes — it must NOT clear the station
      // selection (the operator may be mid-QSO watching a pass approach).
      // Deferred ~320 ms so a double-click (★ toggle) can cancel it first — but
      // that defer only exists to protect the main map's dbl-click-★ from
      // unmounting mid-gesture; the embedded detail globe unmounts nothing on
      // select, so there the click lands instantly.
      if (onSelectSat) {
        const name = hit.name
        if (embedded) {
          onSelectSat(name)
        } else {
          if (satNavTimer.current != null) window.clearTimeout(satNavTimer.current)
          satNavTimer.current = window.setTimeout(() => {
            satNavTimer.current = null
            onSelectSat(name)
          }, 320)
        }
      }
      return
    }
    const call =
      hit?.kind === 'station' ? hit.s.call : hit?.kind === 'dxped' ? hit.card.call : hit?.kind === 'spot' ? hit.sp.call : null
    onSelectCall(call ? (call === selectedCall ? null : call) : null)
  }
  // Double-click = WORK IT (the WSJT-X gesture): spots + DXpeditions hand their
  // call/band/mode/freq to the app's atomic work path (rig jumps band+mode+freq,
  // cockpit opens). Stations stay single-click-select (worked from the cockpit).
  const onDoubleClick = (e: React.MouseEvent) => {
    const [mx, my] = canvasXY(e)
    doubleClickAt(mx, my)
  }
  /** A double-click at (mx, my), canvas layout px. True when it landed on a target, whose meaning it
   *  then has: Street's map must not also zoom. */
  const doubleClickAt = (mx: number, my: number): boolean => {
    const hit = hitTest(mx, my)
    if (!hit) return false
    if (hit.kind === 'sat') {
      // Double-click a bird = toggle ★ favorite (the sat analog of the
      // double-click-to-work idiom). In ★-only view an unstar HIDES the bird
      // on the repaint — deliberate, it just left the tracked set — and the
      // Layers-panel ★/All chip on this same surface is the road back (flip
      // to All, double-click to re-star, flip back).
      // Cancel the pending single-click navigation — this was a ★ gesture.
      if (satNavTimer.current != null) {
        window.clearTimeout(satNavTimer.current)
        satNavTimer.current = null
      }
      // NOT in the embedded detail globe: the Satellites section's own ★/⏰
      // controls sit beside it and hold their own state — a silent toggle here
      // would desync them (and disarm alarms with no UI trace).
      if (!embedded) toggleSatChasing(hit.name, hit.norad)
      return true
    }
    if (!onWorkSpot) return true
    if (hit.kind === 'spot') {
      onWorkSpot({
        call: hit.sp.call,
        band: hit.sp.band,
        mode: hit.sp.mode ?? null,
        skimmed: hit.sp.skimmed,
        freqMhz: hit.sp.freqMhz ?? null,
      })
    } else if (hit.kind === 'dxped') {
      onWorkSpot({
        call: hit.card.call,
        band: hit.card.band,
        mode: dxpedWorkMode(hit.card.modes),
        freqMhz: null,
      })
    } else if (hit.kind === 'ota') {
      // Same atomic work path as a live spot or DXpedition — QSY + set mode + tag the
      // hunt target (Task 1's `program`/`reference`). No transmit: `handleWorkMapSpot` /
      // `DetachedPanel`'s `onWorkSpot` only ever QSY, set mode, and tag.
      onWorkSpot({
        call: hit.sp.activator,
        band: bandLabelForMhz(hit.sp.freqMhz),
        mode: hit.sp.mode || null,
        freqMhz: hit.sp.freqMhz,
        program: hit.sp.program,
        reference: hit.sp.reference,
      })
    }
    return true
  }
  /** On Street the overlay canvas lets the pointer through to MapLibre, which owns drag and zoom, and
   *  the same hit test runs from MapLibre's own events (map CSS px are this canvas's layout px). The
   *  hit targets are where the overlays were last drawn, so a point on the map is first taken back
   *  through the transform that holds that picture on it (an identity once the map has stopped and
   *  redrawn). While the map moves no hover is read, as on the other maps during a drag. A double-click
   *  on a target keeps its meaning here, and only a double-click elsewhere zooms. */
  const onStreetPointer = (e: StreetPointer) => {
    if (e.type === 'out') {
      setHover(null)
      setHoverKey(null)
      return
    }
    if (e.type === 'move' && streetMovingRef.current) return
    const drawn = drawnViewRef.current
    const live = liveViewRef.current
    const t = drawn && live ? streetShift(drawn, live) : { s: 1, x: 0, y: 0 }
    const x = (e.x - t.x) / t.s
    const y = (e.y - t.y) / t.s
    if (e.type === 'move') hoverAt(x, y)
    else if (e.type === 'click') clickAt(x, y, e.x, e.y)
    else if (doubleClickAt(x, y)) e.preventDefault()
  }

  // null snapshot = still LOADING the first poll — show a neutral loading badge
  // rather than "no live data" for the first poll.
  const prov = prop ? prop.source : 'loading'
  const mufKey = layers.muf.visible && intent !== 'vhf'

  return (
    <div className={`map-view${full ? ' map-full' : ''}`} data-projection={kind}>
      {!embedded && (
      <div className="map-toolbar">
        {projection === undefined && (
          <MapPicker
            choices={FLAT_MAP_CHOICES}
            value={kind}
            onPick={(c) => {
              if (c !== '3d') setKind(c)
            }}
          />
        )}
        <div className="map-proj" role="group" aria-label={t('map.zoom.aria')}>
          <button onClick={() => (kind === 'street' ? streetRef.current?.zoomBy(1) : zoomBy(1.3))} title={t('map.zoom.in')} aria-label={t('map.zoom.in')}>
            +
          </button>
          <button onClick={() => (kind === 'street' ? streetRef.current?.zoomBy(-1) : zoomBy(1 / 1.3))} title={t('map.zoom.out')} aria-label={t('map.zoom.out')}>
            −
          </button>
        </div>
        <div className="map-proj" role="group" aria-label={t('map.colorBy.aria')}>
          <button className={colorBy === 'need' ? 'active' : ''} onClick={() => setColorBy('need')} title={t('map.colorBy.need.title')}>
            {t('map.colorBy.need.label')}
          </button>
          <button className={colorBy === 'snr' ? 'active' : ''} onClick={() => setColorBy('snr')} title={t('map.colorBy.snr.title')}>
            {t('map.colorBy.snr.label')}
          </button>
        </div>
        <span className="map-center">
          <RadioTower size={13} aria-hidden="true" /> {t('map.from', { station: myStation })}
        </span>
        <span className={`map-prov prov-${prov}`}>
          {prov === 'live'
            ? t('map.prov.live')
            : prov === 'partial'
              ? t('map.prov.partial')
              : prov === 'cached'
                ? t('map.prov.cached')
                : prov === 'loading'
                  ? '…'
                  : t('map.prov.none')}
        </span>
        <button
          className="map-reset"
          onClick={() => {
            setLayers(DEFAULT_LAYERS)
            setView(DEFAULT_VIEW)
          }}
          title={t('map.reset.title')}
        >
          <RotateCcw size={13} /> {t('map.reset.label')}
        </button>
        {/* Full screen hides the Layers panel, so the way back to a layer has to live out
            here — otherwise the operator is stuck with whatever was on when they pressed it.
            Only while full: nothing changes about the normal toolbar. */}
        {full && (
          <button
            type="button"
            className={`map-chrome-btn map-layers-toggle${layersPeek ? ' active' : ''}`}
            aria-pressed={layersPeek}
            onClick={() => setLayersPeek((p) => !p)}
            title={t('map.layers.toggle.title')}
          >
            <LayersIcon size={13} /> {t('map.layers.head')}
          </button>
        )}
        {/* THE ONE CONTROL, both ways. The same button in the same place goes in and comes
            back out, and it is never hidden by the mode it turns on — the toolbar is the one
            piece of chrome full screen keeps, precisely so the exit is always on screen. */}
        <button
          type="button"
          className={`map-chrome-btn map-full-toggle${full ? ' active' : ''}`}
          aria-pressed={full}
          onClick={() => setFullScreen(!full)}
          title={
            fullScreenWindow
              ? full ? t('map.full.screen.exit.title') : t('map.full.screen.enter.title')
              : full ? t('map.full.exit.title') : t('map.full.enter.title')
          }
        >
          {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />}{' '}
          {full ? t('map.full.exit.label') : t('map.full.enter.label')}
        </button>
      </div>
      )}
      {/* THE APRS MAP'S TOOLBAR: the host's own controls (map picker, filters), then zoom and Centre.
          The same wrapping strip as the main toolbar; no Reset, colour mode or Full screen — full
          screen would cover the cockpit's TX strip, and its Stop TX and TX latch must stay on screen. */}
      {embedded?.aprs && (
        <div className="map-toolbar aprs-map-toolbar">
          {aprsToolbar}
          <div className="map-proj" role="group" aria-label={t('map.zoom.aria')}>
            <button
              type="button"
              onClick={() => ((aprsFitted.current = true), kind === 'street' ? streetRef.current?.zoomBy(1) : setView((v) => ({ ...v, zoom: Math.min(maxZoom, v.zoom * 1.3) })))}
              title={t('map.zoom.in')}
              aria-label={t('map.zoom.in')}
            >
              +
            </button>
            <button
              type="button"
              onClick={() => ((aprsFitted.current = true), kind === 'street' ? streetRef.current?.zoomBy(-1) : setView((v) => ({ ...v, zoom: Math.max(MIN_ZOOM, v.zoom / 1.3) })))}
              title={t('map.zoom.out')}
              aria-label={t('map.zoom.out')}
            >
              −
            </button>
          </div>
          <div className="map-proj" role="group" aria-label={t('aprs.map.reach.aria')}>
            <button type="button" onClick={goLocal} title={t('aprs.map.reach.local.title')}>
              {t('aprs.map.reach.local')}
            </button>
            <button type="button" onClick={goRegion} title={t('aprs.map.reach.region.title', { dist: fmtDistanceKm(REGION_KM, units) })}>
              {t('aprs.map.reach.region')}
            </button>
          </div>
          <button type="button" className="map-chrome-btn" onClick={centreOnMe} title={t('map.centre.title')}>
            <Crosshair size={13} /> {t('map.centre.label')}
          </button>
        </div>
      )}

      <div className="map-body">
        <div className="map-canvas-wrap" ref={wrapRef}>
          {StreetMap && kind === 'street' && streetPack && (!embedded?.aprs || hasSize || (size.w > 0 && streetView != null)) && (
            // THE STREET MAP UNDER THE OVERLAYS: MapLibre's canvas, then this file's overlay canvas,
            // then the chrome. Mounted only while Street is shown (one WebGL context, released on
            // unmount); its © OpenStreetMap credit sits above the overlay canvas.
            // The APRS map opens it at a reach, so it waits for the map's size; pulled flat after that, it stays.
            <Suspense fallback={null}>
              <StreetMap
                ref={streetRef}
                pack={streetPack}
                center={streetOpenAt}
                zoom={streetOpenZoom}
                dim={!!embedded?.aprs}
                onCamera={onStreetCamera}
                onPointer={onStreetPointer}
                cursor={hover ? (hover.info ? 'help' : 'pointer') : undefined}
              />
            </Suspense>
          )}
          <canvas
            ref={canvasRef}
            style={{
              width: '100%',
              height: '100%',
              // Pointer over a feature → pointer (clickable); mid-drag → grabbing;
              // otherwise a NORMAL ARROW — the permanent grab-glove made precise
              // dot clicks feel impossible (operator report). Drag still spins/pans.
              cursor: hover ? (hover.info ? 'help' : 'pointer') : dragging ? 'grabbing' : 'default',
              touchAction: 'none',
              // On Street the pointer goes through to MapLibre (onStreetPointer), and `lockOverlay`
              // moves this canvas onto the map between redraws, from its top-left corner.
              pointerEvents: kind === 'street' ? 'none' : undefined,
              transformOrigin: '0 0',
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={onDoubleClick}
            onPointerCancel={() => {
              // A cancelled pointer (touch interruption) must not strand the
              // grabbing cursor or a phantom drag.
              dragRef.current = null
              setDragging(false)
            }}
            onPointerLeave={() => {
              setHover(null)
              setHoverKey(null)
            }}
          />
          {flarePulsing && (
            // The animated sun + rays overlay (see the fx effect above) — its own
            // canvas so the 20 fps animation never redraws the base map. Mounted
            // only during a flare; never intercepts pointer events.
            <canvas
              ref={fxRef}
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                transformOrigin: '0 0',
              }}
            />
          )}
          {hover && (
            <div
              ref={hoverRef}
              className="map-hover"
              style={{
                ...placeHoverCard({
                  ax: hover.x,
                  ay: hover.y,
                  cw: 0,
                  ch: 0,
                  vw: size.w,
                  vh: size.h,
                  clear: 10 * markerScale,
                }),
                // The card grows with the map for the same reason the icons do — a tooltip
                // read from across the shack needs the type the icons just got. Capped below
                // the marker ceiling: text gains legibility from size faster than a dot does,
                // and an unbounded card starts covering the map it explains.
                '--map-ui-scale': Math.min(1.6, markerScale),
              } as React.CSSProperties}
            >
              {hover.text}
            </div>
          )}
          {station && !pathInfo && station.settled && (
            <div className="map-path" role="status">
              <button type="button" className="map-path-call" {...callCardTrigger(station.call)} {...callMenu.on('map-path', station.call)}>
                {callMenu.at('map-path')}
                {station.call}
              </button>
              <span>{t('map.path.noPosition')}</span>
            </div>
          )}
          {station && pathInfo && (
            <div className="map-path">
              {/* The station's card, from the call in this readout. */}
              <button type="button" className="map-path-call" {...callCardTrigger(station.call)} {...callMenu.on('map-path', station.call)}>
                {callMenu.at('map-path')}
                {station.call}
              </button>
              {station.approx && <span title={t('map.path.approx.title')}>{t('map.path.approx')}</span>}
              <span className="map-path-fig">
                {t('map.path.figure', {
                  brg: (pathMode === 'sp' ? pathInfo.sp : pathInfo.lp).brg,
                  dist: fmtDistanceKm((pathMode === 'sp' ? pathInfo.sp : pathInfo.lp).km, units),
                })}
              </span>
              <div className="map-proj map-path-toggle" role="group" aria-label={t('map.path.aria')}>
                <button className={pathMode === 'sp' ? 'active' : ''} onClick={() => setPathMode('sp')} title={t('map.path.short.title')}>
                  {PATH_SP}
                </button>
                <button
                  className={`${pathMode === 'lp' ? 'active' : ''}${lpSuggested ? ' suggested' : ''}`}
                  onClick={() => setPathMode('lp')}
                  title={lpSuggested ? t('map.path.long.suggested') : t('map.path.long.title')}
                >
                  {PATH_LP}
                </button>
              </div>
            </div>
          )}
          {/* Only over a map with nothing on it: not over live spots or parks, never on the Satellites
              board, whose map is the birds, and never on the 6m/VHF board, whose spots are cut to 6 m and up
              (features/conditions/vhfOnly): an HF decode it leaves out is not "nothing decoded". */}
          {layers.onlyStation.visible && !station && <div className="map-empty-hint">{t('map.onlyStation.nobody')}</div>}
          {!embedded && !layers.onlyStation.visible && intent !== 'sats' && intent !== 'vhf' && !anyLocated && !prop?.spots?.length && otaSpots.length === 0 && (
            <div className="map-empty-hint">{t('map.emptyHint', { grid: myGrid })}</div>
          )}
          {satAllHidden > 0 && (
            <div className="map-empty-hint sats">
              {t('map.sats.allHidden', { count: satAllHidden })}
            </div>
          )}
          {embedded?.aprs && <AprsGroupButtons groups={aprsMarks.groups} lists={aprsMarks.lists} boxRef={aprsGroupsRef} onPress={pressGroup} />}
          {/* The APRS map's Layers panel: the same overlay as Connect's, with the layers that mean
              something on a 2 m packet map (APRS_LAYER_CHOICES). */}
          {embedded?.aprs && (
            <MapLayersPanel className="map-layers" title={t('map.layers.head')} narrow={size.w > 0 && size.w < APRS_LAYERS_OPEN_PX}>
              <MapStylePick pick={mapStyle} onPick={setMapStyle} />
              {APRS_LAYER_CHOICES.map((k) => (
                <div
                  className={`map-layer${streetScale && WORLD_SCALE_LAYERS.includes(k) ? ' street-dim' : ''}`}
                  key={k}
                >
                  <label>
                    <input
                      type="checkbox"
                      checked={layers[k].visible}
                      onChange={(e) => setLayers((L) => ({ ...L, [k]: { ...L[k], visible: e.target.checked } }))}
                    />
                    {k === 'grid' ? t('aprs.map.layer.grid') : layerLabel(k)}
                  </label>
                </div>
              ))}
            </MapLayersPanel>
          )}
          {embedded?.aprs && aprsStreetOffer && kind !== 'street' && aprsMarks.perKm > 0 && Math.min(size.w, size.h) / 2 / aprsMarks.perKm <= STREET_OFFER_KM && (
            <StreetOffer units={units} onGet={aprsStreetOffer} />
          )}
          {aprsScale && (
            <div className="aprs-scale" style={{ width: scaleMax + 16 }} aria-hidden="true">
              <div>
                <span style={{ width: aprsScale.px }}>{aprsScale.label}</span>
              </div>
            </div>
          )}
          {listedCalls.length > 0 && (
            <AprsGroupList
              calls={listedCalls}
              onPick={(call) => {
                setAprsListed(null)
                onSelectAprs?.(call)
              }}
              onClose={() => {
                setAprsListed(null)
                aprsGroupsRef.current?.focus({ preventScroll: true })
              }}
            />
          )}
          {embedded?.aprs && aprsOverlay}
          {/* THE LAYERS PANEL — an overlay pinned top-left of the map: the same place and the same fold
              as on the 3-D globe (MapLayersPanel; why an overlay, not a column: `.map-layers` in
              styles.css). Gated on the embedded/standalone distinction only (the Expert gate went
              2026-07-26). Full screen is the third state: the panel is away, and the toolbar's
              Layers button peeks it back (see `layersPeek`). Rendered BEFORE the space-weather chip stack: it
              sits beside it via a sibling selector (`.map-layers ~ .wx-chip-stack`). */}
          {!embedded && (!full || layersPeek) && (
            // Folded by default where it would cover the Conditions rail's band list (the 1024×768
            // floor), unless the operator has chosen (MapLayersPanel `narrow`).
            <MapLayersPanel
              className="map-layers"
              title={t('map.layers.head')}
              narrow={boardHost || (prop != null && size.w > 0 && size.w < OVERLAYS_SIDE_BY_SIDE_PX)}
            >
              <MapStylePick pick={mapStyle} onPick={setMapStyle} />
              {(Object.keys(picks) as LayerKey[]).map((k) => (
                // At street scale the world-scale fields show no detail: dimmed, saying why. Their
                // state is the operator's and is never touched here.
                <div
                  className={`map-layer${streetScale && WORLD_SCALE_LAYERS.includes(k) ? ' street-dim' : ''}`}
                  key={k}
                  title={streetScale && WORLD_SCALE_LAYERS.includes(k) ? t('map.street.worldScale') : flatEntry(k).tip()}
                >
                  <label>
                    <input
                      type="checkbox"
                      checked={k === 'aurora' ? auroraOn : picks[k].visible}
                      onChange={(e) => {
                        // Unticking the aurora during a storm is the operator's off, in one click
                        // whoever had it on: it sticks until the storm is over. Their own choice is
                        // written too, unless the storm alone had it on (then it was already off).
                        if (k === 'aurora' && storm && !e.target.checked) setAuroraDismissal(true)
                        if (!(k === 'aurora' && auroraAuto)) {
                          setLayers((L) => ({ ...L, [k]: { ...L[k], visible: e.target.checked } }))
                        }
                      }}
                    />
                    {layerLabel(k)}
                  </label>
                  {k === 'aurora' && auroraAuto && <span className="map-layer-note">{t('map.layer.aurora.auto')}</span>}
                  {k === 'aurora' && auroraPic?.mode === 'ovation' && auroraTimes?.forecastAt != null && (
                    <AuroraForecastNote forecastAt={auroraTimes.forecastAt} observedAt={auroraTimes.observedAt} />
                  )}
                  {notes[k] && (
                    // On, and nothing of it is on the map: the row says why.
                    <span className="map-layer-note" data-stale="">
                      {notes[k]}
                    </span>
                  )}
                  {k === 'flare' && (
                    // The layer is event-driven (nothing draws below an M1 flare), so
                    // give the operator a way to SEE it on a quiet sun: a 60 s
                    // simulated X2, map visuals only, chip labeled PREVIEW.
                    <>
                      <button
                        type="button"
                        className={`flare-preview${flarePreview ? ' active' : ''}`}
                        onClick={() => {
                          setReplayMs(null)
                          setFlarePreview((p) => !p)
                        }}
                        title={t('map.flare.preview.title')}
                      >
                        {flarePreview ? t('map.flare.preview.stop') : t('map.flare.preview.start')}
                      </button>
                      <ReplayButton
                        on={replayAt != null}
                        win={replayWin}
                        startMs={replayStart(flareNoaa?.series, nowMs)}
                        onStart={(ms) => {
                          setFlarePreview(false)
                          setReplayMs(ms)
                        }}
                        onStop={() => setReplayMs(null)}
                      />
                    </>
                  )}
                  {k === 'sats' && picks.sats.visible && (
                    // The ★/All chip, ON the surface it filters. The Passes pane
                    // carries the same chip, but that pane may not be placed in the
                    // layout at all — a persisted default-ON filter with no control
                    // in sight would silently thin the sky. Also the road back after
                    // a double-click unstar hides a bird in ★-only view.
                    <button
                      type="button"
                      className={`sat-fav-toggle${satFav ? ' on' : ''}`}
                      aria-label={t('map.sats.filter.aria')}
                      aria-pressed={satFav}
                      title={
                        !satFav
                          ? t('map.sats.filter.off.title')
                          : satChaseKeys().names.size === 0
                            ? t('map.sats.filter.none.title')
                            : t('map.sats.filter.on.title')
                      }
                      onClick={() => setSatFavOnly(!satFav)}
                    >
                      {satFav ? '★' : t('map.sats.filter.all')}
                    </button>
                  )}
                  {k === 'coverage' && (
                    <select
                      className="map-coverage-dim"
                      value={coverageDim}
                      onChange={(e) => setCoverageDim(e.target.value as 'grids' | 'zones')}
                      title={t('map.coverage.dim.title')}
                      aria-label={t('map.coverage.dim.aria')}
                    >
                      {/* The <option> VALUES are persisted tokens; only these labels are read. */}
                      <option value="grids">{t('map.coverage.dim.grids')}</option>
                      <option value="zones">{t('map.coverage.dim.zones')}</option>
                    </select>
                  )}
                  {k !== 'onlyStation' && (
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={picks[k].opacity}
                      onChange={(e) => setLayers((L) => ({ ...L, [k]: { ...L[k], opacity: Number(e.target.value) } }))}
                      aria-label={t('map.layer.opacity.aria', { layer: layerLabel(k) })}
                    />
                  )}
                </div>
              ))}
            </MapLayersPanel>
          )}
          {/* THE SPACE-WEATHER CHIP STACK — one column beside the Layers panel, so a chip can grow
              (the flare chip unfolds) without covering the next. Later overlays add their chip here.
              Always rendered: the storm-watch chip decides for itself whether it shows, and an empty
              stack lets the pointer through and takes no room. On a narrow map it shows two chips
              and one "+N more" for the rest (WxChipStack). Not on an embedded map (#496): the sat
              globe carries no space-weather overlays, and NOAA's storm-watch chip sat over its track. */}
          {!embedded && (
          <WxChipStack
            compact={size.w > 0 && size.w < OVERLAYS_SIDE_BY_SIDE_PX}
            chips={[
              replayAt != null && {
                key: 'replay',
                node: (
                  <ReplayBar
                    atMs={replayAt}
                    win={replayWin}
                    nowMs={nowMs}
                    series={flareNoaa?.series ?? []}
                    flux={replayX}
                    footDrawn={flareShown}
                    onScrub={setReplayMs}
                    onBack={() => setReplayMs(null)}
                  />
                ),
              },
              replayAt == null &&
                flareShown &&
                flareFoot &&
                xrayEff != null && {
                  key: 'flare',
                  now: flarePreview ? undefined : { card: 'flare', flux: xrayEff },
                  node: (
                    <FlareChip
                      xrayLong={xrayEff}
                      foot={flareFoot}
                      noaa={noaaNow}
                      qth={myQth ?? me}
                      nowMs={nowMs}
                      snapAt={prop?.spaceWx?.xrayAt ?? null}
                      preview={flarePreview}
                      regions={solarRegions}
                    />
                  ),
                },
              pcaChip && pca && capPic && { key: 'pca', now: { card: 'pca', level: sScale(pca) }, node: <PcaChip pca={pca} pic={capPic} nowMs={nowMs} /> },
              auroraPic &&
                auroraOval != null &&
                (storm || auroraPic.mode !== 'ovation') && {
                  key: 'aurora',
                  now: { card: 'aurora', ...stormLevels(kn, arrival) },
                  node: <AuroraChip pic={auroraPic} level={stormG} stormWhy={storm ? auroraStormWhy(kn, arrival) : null} />,
                },
            ]}
          />
          )}
          {prop && (
            <MapInsightRail
              prop={prop}
              outlook={outlook}
              onBandClick={onFocusBand}
              activeBand={focusBand}
              foldedByDefault={boardHost}
            />
          )}
          {/* The dark palette's scope, never shown: a Dark map reads its marker inks here (`inkWellRef`). */}
          <span ref={inkWellRef} className="well" hidden />
        </div>
      </div>
      {/* THE KEYS, in a strip under the map so that neither covers any of it (`.map-keys` in styles.css). The MUF
          key reads 40 m to 10 m: an HF scale, so the 6m/VHF board, which asks about 6 m and up, does not carry it
          (the diamonds keep their hover). */}
      {embedded?.aprs && (
        <div className="map-keys">
          <AprsMapKey />
        </div>
      )}
      {(!embedded || mufKey) && (
        <div className="map-keys">
          {mufKey && <MufLegend />}
          {!embedded && <MapLegend reach={layers.reach.visible && reachLines.length > 0} edge={lightMap ? MARKER_HALO : undefined} />}
        </div>
      )}
    </div>
  )
}


/** How long past its forecast time an OVATION oval may be before the row says how old it is: the
 *  oval is normally a forecast for 30–90 min ahead, refreshed every few minutes, so a forecast
 *  time half an hour gone means the feed has stopped. */
const AURORA_PAST_SECS = 30 * 60

/** The aurora layer row's second line: the oval is a forecast, for this time (NOAA OVATION's own
 *  `Forecast Time`), from the solar wind observed at its `Observation Time` (on hover). Past
 *  AURORA_PAST_SECS it dims and says how long ago that was. */
export function AuroraForecastNote({ forecastAt, observedAt }: { forecastAt: number; observedAt: number | null }) {
  const time = zoneStamp(forecastAt)
  const past = Math.floor(Date.now() / 1000 - forecastAt)
  const old = past >= AURORA_PAST_SECS
  const title =
    observedAt != null
      ? `${t('map.layer.aurora.forecast.title', { time })} · ${t('map.layer.aurora.observed', { time: zoneStamp(observedAt) })}`
      : t('map.layer.aurora.forecast.title', { time })
  return (
    <span className="map-layer-note" data-stale={old ? '' : undefined} title={title}>
      {old ? t('map.layer.aurora.forecast.past', { time, ago: agoLabel(past) }) : t('map.layer.aurora.forecast', { time })}
    </span>
  )
}

/** Legend for the ionosonde-MUF dots — the blue→red scale (low band → high band open),
 * matching `mufDotColor`, so a red dot reads as "10m is open at that sonde". */
