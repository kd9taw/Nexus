// The opt-in WebGL 3-D globe (react-globe.gl → globe.gl → three.js) for higher-end
// machines. The 2-D Canvas globe (MapView) stays the universal default; this is lazy-
// loaded, so a low-end shack PC never downloads three.js unless the operator turns it on.
// It reuses the SAME propagation data as MapView (spots, the operator's QTH, the selected
// station) and renders it on a real sphere wearing NASA's Blue Marble by day and Black Marble by
// night (features/globeBasemap.ts), crossing at a subsolar day/night terminator, band-colored spots,
// selected/heard-me great-circle arcs, a QTH ping, a starfield, and bloom. Phase A of the
// 3-D plan (look + foundation).
// On a tracked satellite pass it ALSO becomes the "this pass" view:
// the orbit arc ahead/behind, the bird's footprint, and a line-of-sight
// ray from the QTH to the bird — the 2-D map stays the "everything at once" view.
//
// Its WebGL context is handed back when the globe goes (Flat picked, Connect closed), and a loss
// while it is shown is survived, with "3D view paused" and a Reload after RESTORE_WAIT_MS: both in
// globeWebgl.tsx, shared with the Logbook's globe. The probe below hands its own context back too.
//
// ⚠️ ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Satellite names, bands, grids,
// bearings, elevations, km and the layer ids are technical tokens and stay here; `MUF` is
// the acronym itself and is a named constant below. The prose is in the catalog under
// `globe.*`, and the two legends + the ★-filter hint come from `map.*` because the 2-D map
// and this globe are deliberately identical there.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { heatPulse, sectorPulse } from '../features/pulse'
import { HEAT_SPREAD, auroraField, fieldMesh, heatField, setAurora, setField, washField, type FieldMesh } from '../features/globeFields'
import { AMBIENT_FRAMES, AMBIENT_RATES, AMBIENT_RETRY_MS, CURTAIN_TALL, ambientRate, curtainMesh, lightSeconds, lightSince, lookCurtains, poolMesh, setCurtains, setPools, whenDrawn, type LightMesh, type Pool } from '../features/globeLight'
import { CAP_EDGE_INK, auroraCurtainInks, auroraEdgeInk, auroraInk, capInk, flareInk, inkCss, type Ink } from '../alertColors'
import { motionReduced } from '../needleBallistics'
import { LINE_FADE, lineMesh, setLines, type LineMesh, type SignalLine } from '../features/globeLines'
import { globeWithoutOthers, loadGlobeLayers, saveGlobeLayers, type GlobeLayers } from '../features/globeLayers'
import { useStableByKey } from '../features/useStableByKey'
import {
  filterSatsToChased,
  isSatChased,
  satChaseKeys,
  satFavOnly,
  setSatFavOnly,
  SAT_CHASE_EVENT,
} from '../features/satChase'
import * as THREE from 'three'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import Globe, { type GlobeMethods } from 'react-globe.gl'
import earthNightUrl from '../assets/earth-night.webp'
import { basemapAt, loadBasemap, type BasemapScale } from '../basemap'
import {
  GLOBE_AMBIENT,
  GLOBE_BLOOM_THRESHOLD,
  GLOBE_CITY_LIGHTS,
  GLOBE_FIFTY_ABOVE,
  GLOBE_SUN,
  GLOBE_TEN_BELOW,
  disposeGlobeLines,
  globeLines,
  nightOnlyEmissive,
  loadDayImage,
  readMapInks,
} from '../features/globeBasemap'
import { usePaletteKey } from '../usePaletteRoles'
import { gridOnEarth, gridToLatLon } from '../grid'
import { BEAM_LINE, beamLines, useBeamHeading } from '../features/beamHeading'
import { drawRarityRing, presenceFade, rarityInk, spotFade } from '../features/mapMarks'
import { placeHoverCard, MARKER_HALO, markerScaleFor, needColor } from './MapView'
import { MOON_DISC, SUN_DISC, SUN_REACH, drawMoon, drawSun } from '../features/skyGlyphs'
import { STANDARD_SKY, type SkyToken } from '../features/skins'
import { bandColor, openingModeColor } from '../bandColors'
import { drawWedgeTags, fillTriangles, mostCovered, placeWedgeTags, wedgeFills, wedgeHoverAt, wedgePatches, wedgeRing, wedgeTagSize, wedgesOf, type WedgeTag, type WedgeView } from '../features/openingWedges'
import { bandRings, flareFootprint, sunWarmth, warmSunInk, type FlareNoaa } from '../flareNow'
import { FlareChip } from './prop/FlareChip'
import { AuroraChip, PcaChip } from './prop/CapsChips'
import { auroraPicture, auroraStorm, auroraStormWhy, capPicture, capShown, heldUntil, kpAlert, setAuroraDismissal, sScale, stormLevels, useAuroraDismissal, useWakeAt } from '../capsNow'
import { ARRIVAL_OUTLOOK, KP_FORECAST, SOLAR_REGIONS, useFeed } from '../features/connectFeeds'
import { clampReplay, replayFlux, replayStart, replayWindow, REPLAY_SPAN_SECS } from '../replay'
import { regionsUntil } from '../sunRegions'
import { ReplayBar, ReplayButton } from './prop/ReplayBar'
import {
  subsolarPoint,
  moonAt,
  destinationPoint,
  rangeRing,
} from '../mapGeo'
import { getAurora, getPca, getSatellites, getSatTrackStatus } from '../api'
import { logSource } from '../features/logSource'
import cqzonesUrl from '../data/cqzones.geojson?url'
import { spotTooltip } from '../propViz'
import { txPaths, rxPaths } from '../features/mapPaths'
import { ribbonFor } from '../features/pathRibbon'
import { useMapStation } from '../features/mapStation'
import { layerNotes, propFacts, type LayerNotes } from '../features/layerNotes'
import { globeEntry } from '../features/conditions/mapLayers'
import type { RibbonInk } from '../features/pathRoute'
import { t, type MessageKey } from '../i18n'
import { fmtDistanceKm, useUnits } from '../units'
import { useEffectiveWidthAtLeast } from '../useViewport'
import { MapInsightRail } from './prop/MapInsightRail'
import { WxChipStack } from './prop/WxChipStack'
import { GLOBE_PANELS_OPEN_PX, MapLayersPanel, OVERLAYS_SIDE_BY_SIDE_PX } from './MapLayersPanel'
import { MapLegend, MufLegend } from './MapLegend'
import { drawOwnTag, ownTagFont, ownTagKeep, ownTagSize, placeOwnTag, type Box, type Mark, type TagSpot } from '../features/ownStationTag'
import { useMapPanels } from './useMapPanels'
import { useRootFontPx } from '../useTextSize'
import type { Theme } from '../useTheme'
import { GlobePaused, useGlobeWebgl } from './globeWebgl'
import type {
  PropagationSnapshot,
  PathPrediction,
  MufStation,
  AuroraOval,
  AuroraPoint,
  PcaView,
  SatView,
  SatTrackStatus,
  Station,
  NeedTag,
} from '../types'

const EARTH_KM = 6371 // for altKm → globe-radius altitude units

/** How long the globe keeps drawing after the last change before its render loop pauses. */
const IDLE_RENDER_MS = 1500

/**
 * How high every opening wedge lies, its fill and its outline alike, in globe radii.
 *
 * ⚠️ A FILL NEVER WRITES DEPTH (`wedgeMaterial`). The library's own cap material does, so of two wedges
 * that overlap, whichever stood nearer the camera hid the other. Each cap is flat triangles that dip
 * under their nominal height by more than any gap between two wedges, so which one stood nearer changed
 * across the wedge: dark hatched patches where the second fill was refused. Without the write every fill
 * is blended, in one fixed order, and no two heights have to differ.
 */
const SECTOR_ALT = 0.006
/** The fills' triangles, in degrees. A flat triangle dips under its height, the more the larger it is, and at
 *  SECTOR_ALT the ground is near: at 12 degrees some lie below it. */
export const SECTOR_STEP_DEG = 3

/**
 * The camera's near plane, `alt` world units above the ground (the globe's radius is 100). The library
 * leaves it at 0.05 for every view, and one step of a 24-bit depth buffer is distance² / (near × 2²⁴): at
 * the opening view that is 0.06 units and from far out more than the 0.15 to 1 that lift the lines and
 * layers off the ground, which then fought it. At a hundredth of the height a step stays under 0.06 at
 * the farthest zoom, and only what is that near the lens is cut.
 */
export const globeNear = (alt: number) => Math.max(0.05, alt * 0.01)

/** Interpolate a satellite's subpoint from its per-minute ground track at unix `tSec`. */
function satPosAt(track: [number, number, number][], tSec: number): { lat: number; lon: number } | null {
  if (track.length === 0) return null
  if (tSec <= track[0][0]) return { lat: track[0][1], lon: track[0][2] }
  for (let i = 1; i < track.length; i++) {
    if (tSec <= track[i][0]) {
      const [t0, la0, lo0] = track[i - 1]
      const [t1, la1, lo1] = track[i]
      const f = (tSec - t0) / (t1 - t0 || 1)
      let dlon = lo1 - lo0
      if (dlon > 180) dlon -= 360
      if (dlon < -180) dlon += 360
      return { lat: la0 + (la1 - la0) * f, lon: lo0 + dlon * f }
    }
  }
  const last = track[track.length - 1]
  return { lat: last[1], lon: last[2] }
}

/**
 * The tracked pass's palette. Teal is the 2-D map's CHASED-bird colour (2D↔3D
 * parity — one bird must not change colour between the two surfaces). The sight
 * line is deliberately the only WARM, SOLID, off-surface line the globe draws:
 * every hue here is already spoken for (the band palette runs the whole wheel),
 * so shape and value are what separate it from the orbit, not hue alone.
 */
const PASS_TRACK = '#5eead4'
const PASS_LOS = '#ffe9c4'
/** Camera height for pass framing: a bird anywhere above the QTH's horizon is at
 * most ~25° of arc away, and both ends fit comfortably at this altitude. */
const PASS_ALT = 1.5

/**
 * Where the bird IS, from the tracker's own look angle + slant range: its
 * sub-point, its altitude, and the ground distance from the QTH.
 *
 * Plane geometry in the QTH's local vertical — the sight line's radial component
 * is `range·sin(el)` (on top of the Earth's radius) and its horizontal component
 * `range·cos(el)`, so the Earth-centred angle out to the sub-point is the atan2
 * of the two. Deriving the whole scene from the SAME numbers the rotor is
 * following is what keeps it honest: no second propagation of our own to drift
 * away from the tracker.
 */
export function birdFromLook(
  qth: { lat: number; lon: number },
  azDeg: number,
  elDeg: number,
  rangeKm: number,
): { lat: number; lon: number; altKm: number; groundKm: number } {
  const el = (elDeg * Math.PI) / 180
  const radial = EARTH_KM + rangeKm * Math.sin(el)
  const horiz = rangeKm * Math.cos(el)
  const groundKm = Math.atan2(horiz, radial) * EARTH_KM
  const sub = destinationPoint(qth, azDeg, groundKm)
  return { lat: sub.lat, lon: sub.lon, altKm: Math.hypot(radial, horiz) - EARTH_KM, groundKm }
}

/** Seconds → "m:ss", floored at zero (a pass never counts past LOS). */
function mmss(secs: number): string {
  const s = Math.max(0, Math.floor(secs))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

type RGB = [number, number, number]
/** Create/update a layer of pools of light on the ground (features/globeLight): where the globe used to draw a crowd
 *  of dots. `store` keeps each layer's mesh across renders; a layer with nothing to show is hidden. */
function syncPools(g: GlobeMethods, store: Record<string, LightMesh>, key: string, pools: Pool[], alt: number, order = 1) {
  let mesh = store[key]
  if (pools.length === 0) {
    if (mesh) mesh.visible = false
    return
  }
  if (!mesh) {
    mesh = store[key] = poolMesh(key, alt, order)
    g.scene().add(mesh)
  }
  setPools(mesh, pools)
  mesh.visible = true
}

const addField = (g: GlobeMethods, mesh: FieldMesh) => {
  g.scene().add(mesh)
  return mesh
}

/** Create/update a line-overlay layer (range rings, CQ zones) as a Group of THREE.Lines. A graphics card draws those one
 *  device pixel wide whatever they ask, so a line whose color must be read says its width in `px` and is a Line2. */
function syncLines(
  g: GlobeMethods,
  store: Record<string, THREE.Group>,
  key: string,
  polylines: [number, number][][], // each = [lat, lng][]
  color: string,
  opacity: number,
  visible: boolean,
  alt = 0.002,
  dashed = false,
  px = 0,
  dash: readonly [number, number] = [1.6, 1.1],
) {
  const prev = store[key]
  if (prev) {
    g.scene().remove(prev)
    // The group's lines share one material: dispose each geometry, and the material once.
    let mat: THREE.Material | null = null
    prev.traverse((o) => {
      const l = o as THREE.Line
      l.geometry?.dispose?.()
      if (l.material) mat = l.material as THREE.Material
    })
    ;(mat as THREE.Material | null)?.dispose()
    delete store[key]
  }
  if (!visible || polylines.length === 0) return
  const grp = new THREE.Group()
  // Dash lengths in world units (the globe's radius is 100). No depth write: a see-through line that wrote it cut a
  // gap into any fill drawn after it.
  const look = { color, transparent: true, opacity, depthWrite: false }
  const dashes = { dashSize: dash[0], gapSize: dash[1] }
  const wide = px > 0 ? new LineMaterial({ ...look, ...dashes, dashed, linewidth: px }) : null
  const mat = wide ?? (dashed ? new THREE.LineDashedMaterial({ ...look, ...dashes }) : new THREE.LineBasicMaterial(look))
  for (const line of polylines) {
    const pts = line.map(([la, lo]) => {
      const c = g.getCoords(la, lo, alt)
      return new THREE.Vector3(c.x, c.y, c.z)
    })
    if (pts.length < 2) continue
    const l = wide
      ? new Line2(new LineGeometry().setFromPoints(pts), wide)
      : new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat)
    if (dashed) l.computeLineDistances()
    grp.add(l)
  }
  grp.name = key
  store[key] = grp
  g.scene().add(grp)
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t))
/** MUF (MHz, 7–30): cool blue (low) → warm red (high). */
const mufRgb = (mhz: number): RGB => {
  const t = (mhz - 7) / 23
  return [lerp(0.3, 1, t), lerp(0.55, 0.32, t), lerp(1, 0.2, t)]
}
/** #rrggbb → normalized RGB (for the band-colored heat layer). */
const hexRgb = (hex: string): RGB => {
  const c = new THREE.Color(hex)
  return [c.r, c.g, c.b]
}
/** An alert's color (alertColors.ts), the same way. */
const inkColor = ([r, g, b]: Ink) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
const inkRgb = (ink: Ink): RGB => {
  const c = inkColor(ink)
  return [c.r, c.g, c.b]
}

interface Props {
  /** The operator's Maidenhead grid — places + frames the QTH. */
  myGrid: string
  /** The operator's callsign, on the tag that marks their station (the 2-D maps' own). Empty, the grid stands in. */
  myCall: string
  /** The UI theme: the tag is drawn in its inks. */
  theme?: Theme
  /** The propagation snapshot (spots + the on-map insight rail's data). */
  prop: PropagationSnapshot | null | undefined
  /** The selected station's call (drives the highlighted arc), or null. */
  selectedCall: string | null
  /** Click a spot → select it (same handler as the 2-D map). */
  onSelectCall: (call: string | null) => void
  /** Path/band outlook for the insight rail's MUF ceiling. */
  outlook?: PathPrediction | null
  /** Focus a band from the insight rail. */
  onBandClick?: (band: string) => void
  /** The currently focused band. */
  activeBand?: string | null
  /** Ionosonde MUF stations (the only overlay feed that comes via a prop, like 2-D). */
  muf?: MufStation[]
  /** GOES long-band X-ray flux (W/m²) — drives the flare D-RAP layer. */
  xrayLong?: number | null
  /** What NOAA says beside that flux (trace, event, D-RAP grid); null for simulated flux. */
  flareNoaa?: FlareNoaa | null
  /** The operator's own decoded stations (the 'My decodes' layer). */
  stations?: Station[]
  /** What each heard call is needed for (the flat map's own): its pool of light takes the need's color. */
  needByCall?: Map<string, NeedTag>
  /** Draw US state borders (default on, matching the 2-D map). */
  showStates?: boolean
  /** Bumped by a host that rewrote this surface's stored layer picks (Connect's layouts:
   *  features/connectPresets `mapLayers`): the globe reads them again. */
  layersRev?: number
  /** Why each layer that is on draws nothing now (the 2-D map's `onLayerNotes`). */
  onLayerNotes?: (notes: LayerNotes) => void
}

const GETTING_OUT = '#3ddc6a' // a station that heard ME (matches the 2-D map)
const PATH_RX = '#8fb8d8' // a station I decoded — the RX arc (matches MapView's PATH_RX)

/** The path ribbon's reliability inks. The globe is a dark night sphere in either UI theme, so
 * these are the dark theme's inks whatever the theme (the light theme's darker ones lose their
 * contrast on it); closed is a lighter grey than the 2-D map's, so a label reads over the grey
 * state and province lines. */
function ribbonInk(i: RibbonInk | null): string {
  if (i === 'open') return '#69d98d'
  if (i === 'marginal') return '#f1ca47'
  if (i === 'closed') return '#aab1b7'
  return '#a9d4ff'
}
/** The polar stretch on the globe: the dark theme's aurora violet, for the same reason. */
const GLOBE_ROUTE_POLAR = '#c77dff'
/** Every ribbon stretch on the globe, drawn in this order (later on top): the polar cap, the grey
 * line, then what a flare or a proton event hits NOW on the drawn band (features/pathNow) — the
 * dark theme's inks, as above. */
const GLOBE_STRETCHES = [
  ['polar', GLOBE_ROUTE_POLAR],
  ['grey', '#ffc86e'],
  ['flareWeak', '#ffa64d'],
  ['flareOut', '#ff4d4d'],
  ['pca', '#ff5ce1'],
] as const
/** A ribbon label's size (world units; the globe's radius is 100): larger than the opening
 * labels, so a heading is found at a glance. */
const RIBBON_LABEL_SCALE: [number, number] = [30, 5.6]
/** The ribbon sits just above the other line overlays (greyline 0.004). */
const PATH_ALT = 0.005
/** How wide its lines are (px): the short path the wider, as on the 2-D map until its LP is picked (this globe has no
 *  such pick), and a stretch a little wider than the route it lies on. */
const PATH_PX = { short: 2, long: 1.5 } as const
const STRETCH_PX = 0.75
/** The beam's lines lie under the ribbon, over the grey line. */
const BEAM_ALT = 0.0045

/** Canvas-text sprite for the opening-sector labels ("6m Sporadic-E") — the 2-D map
 * labels its sectors; the globe must too (2D↔3D parity). */
function textSprite(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 48
  const ctx = c.getContext('2d')
  if (ctx) {
    ctx.font = 'bold 26px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(0,0,0,0.8)'
    ctx.shadowBlur = 6
    ctx.fillStyle = color
    ctx.fillText(text, 128, 24)
  }
  const tex = new THREE.CanvasTexture(c)
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
  const sp = new THREE.Sprite(mat)
  sp.scale.set(22, 4.1, 1)
  return sp
}

/** How high above the surface the sun and moon markers sit (globe radii): off the ground, so the
 *  sphere never cuts them in half, and low enough to read as over their own points. */
const SKY_ALT = 0.03
/** A sky sprite's size in world units, where the globe's radius is 100: the sun's glyph spans 12 and
 *  its disc 5 (`SUN_REACH` radii fill the sprite); the moon keeps the 2-D map's proportion to it. */
const SKY_SCALE = 12
/** The sun's disc on a sky sprite's canvas of `size` px, and the moon's beside it. */
const sunDiscOn = (size: number) => size / 2 / SUN_REACH
const moonDiscOn = (size: number) => (sunDiscOn(size) * MOON_DISC) / SUN_DISC

/** The sun's and the moon's inks right now (styles.css MAP SKY). The same in every theme by rule
 *  (styles-skins.test.ts), so a painted sprite never goes stale on a theme change. */
const skyInkNow = (token: SkyToken) =>
  getComputedStyle(document.documentElement).getPropertyValue(token).trim() || STANDARD_SKY[token]

/** Paint (or repaint) a sky sprite's canvas with `draw` — the moon's picture changes with its phase. */
function paintSky(sprite: THREE.Sprite, draw: (ctx: CanvasRenderingContext2D, size: number) => void): void {
  const tex = sprite.material.map
  const c = tex?.image as HTMLCanvasElement | undefined
  const ctx = c?.getContext('2d')
  if (!tex || !c || !ctx) return
  ctx.clearRect(0, 0, c.width, c.height)
  draw(ctx, c.width)
  tex.needsUpdate = true
}

/** A sprite on a small canvas of its own, named so the scene can be read back: the sun or the moon
 *  above the globe, in the 2-D map's glyphs. The globe's depth hides it on the far side. */
function skySprite(name: string): THREE.Sprite {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const mat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
  const sp = new THREE.Sprite(mat)
  sp.name = name
  sp.scale.set(SKY_SCALE, SKY_SCALE, 1)
  return sp
}

/** `MUF` is the acronym for Maximum Usable Frequency — a technical token that reads the
 * same in every language, so it is a constant rather than a catalog entry. It is the one
 * layer in the list below whose whole name is a token. */
const MUF_LABEL = 'MUF'

type GlobeLayerKey =
  | 'spots'
  | 'decodes'
  | 'arcs'
  | 'rxarcs'
  | 'paths'
  | 'onlyStation'
  | 'dxped'
  | 'heat'
  | 'openings'
  | 'flare'
  | 'aurora'
  | 'muf'
  | 'pca'
  | 'greyline'
  | 'sunMoon'
  | 'sats'
  | 'pass'
  | 'rings'
  | 'beam'
  | 'cqzones'
  | 'coverage'
  | 'states'
  | 'grid'
  | 'lights'

/** The layer rows in panel order. Each name is looked up when the panel RENDERS, never at
 * import — this is module state, and resolving it here would freeze the load-time locale. */
type GlobeLayerRow = { k: GlobeLayerKey } & ({ labelKey: MessageKey } | { label: string })
const LAYER_ROWS: readonly GlobeLayerRow[] = [
  { k: 'spots', labelKey: 'globe.layer.spots' },
  { k: 'decodes', labelKey: 'globe.layer.decodes' },
  { k: 'arcs', labelKey: 'globe.layer.arcs' },
  { k: 'rxarcs', labelKey: 'globe.layer.rxarcs' },
  // The 2-D map's two, under its names.
  { k: 'paths', labelKey: 'map.layer.paths.label' },
  { k: 'onlyStation', labelKey: 'map.layer.onlyStation.label' },
  { k: 'dxped', labelKey: 'globe.layer.dxped' },
  { k: 'heat', labelKey: 'globe.layer.heat' },
  { k: 'openings', labelKey: 'globe.layer.openings' },
  { k: 'flare', labelKey: 'globe.layer.flare' },
  { k: 'aurora', labelKey: 'globe.layer.aurora' },
  { k: 'muf', label: MUF_LABEL },
  { k: 'pca', labelKey: 'globe.layer.pca' },
  { k: 'greyline', labelKey: 'globe.layer.greyline' },
  { k: 'sunMoon', labelKey: 'globe.layer.sunMoon' },
  { k: 'sats', labelKey: 'globe.layer.sats' },
  { k: 'pass', labelKey: 'globe.layer.pass' },
  { k: 'beam', labelKey: 'map.layer.beam.label' },
  { k: 'rings', labelKey: 'globe.layer.rings' },
  { k: 'cqzones', labelKey: 'globe.layer.cqzones' },
  { k: 'coverage', labelKey: 'globe.layer.coverage' },
  { k: 'states', labelKey: 'globe.layer.states' },
  { k: 'grid', labelKey: 'globe.layer.grid' },
  { k: 'lights', labelKey: 'globe.layer.lights' },
]

// ── layer accessors, HOISTED OUT OF THE JSX ─────────────────────────────────────────────────
//
// ⚠️ An accessor written inline in the JSX is a NEW FUNCTION on every render, react-kapsule
// forwards any prop that is `!==` the last one, and three-globe's paths and polygons layers
// declare theirs WITHOUT `triggerUpdate: false` — so each one re-ran the layer's `update()`,
// which re-digests every object it holds. For the state borders that is `calcPath` plus two
// vertex arrays across **302 line-strings / 11,664 coordinates**, three times a second, with
// nothing on the map changing (App re-renders the globe on every 300 ms snapshot, and States
// is on by default). Same mechanism as the spot factory in 2432b38f, one layer over; these are
// all pure, so module scope is the whole fix.
//
// Not every accessor matters: the rings layer declares `ringColor` and its four siblings
// `triggerUpdate: false`, so an inline one there reaches the layer and changes nothing. Check
// the prop's declaration before assuming either way.
//
// None but the spots' own (`spotElement`) is left: a new one goes here.

const wedgeMaterials = new Map<string, THREE.MeshBasicMaterial>()
/** One see-through fill per opening mode, shared by its wedges. See SECTOR_ALT for `depthWrite`; the front side alone,
 *  so the far side of the shell never shows past the globe's edge. */
function wedgeMaterial(mode: string): THREE.MeshBasicMaterial {
  let m = wedgeMaterials.get(mode)
  if (!m) {
    // The deep tint the fills have always had: the colour's linear parts read as if they were sRGB.
    const c = new THREE.Color(openingModeColor(mode))
    c.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace)
    m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.FrontSide })
    wedgeMaterials.set(mode, m)
  }
  return m
}

const NO_STATIONS: readonly Station[] = []
/** A heard station's light where nothing is needed, and where all of them are worked. */
const HEARD_RGB: RGB = [0.14, 0.36, 0.74]
const WORKED_RGB: RGB = [0.13, 0.19, 0.3]
const NEED_ORDER: readonly NeedTag[] = ['NewEntity', 'NewIota', 'NewZone', 'NewBand', 'NewMode', 'Confirm']

/** The Connect globe. Reload, on a globe whose WebGL context was lost and never came back, mounts it
 *  afresh: the same path as picking 3D again (the layers come back from their store). */
export default function Globe3D(props: Props) {
  const [mount, setMount] = useState(0)
  return <Globe3DView key={mount} {...props} onReload={() => setMount((n) => n + 1)} />
}

/** How high the live spots float over the globe, in globe radii: what they are drawn at, and what the tag keeps off. */
const SPOT_ALT = 0.01

function Globe3DView({
  myGrid,
  myCall,
  theme,
  prop,
  selectedCall,
  onSelectCall,
  outlook,
  onBandClick,
  activeBand,
  muf,
  xrayLong,
  flareNoaa = null,
  stations: stationsProp,
  needByCall,
  showStates = true,
  layersRev = 0,
  onLayerNotes,
  onReload,
}: Props & { onReload: () => void }) {
  // The roster, CONTENT-keyed: App sends a new array on every 300 ms snapshot. The RX arcs, the
  // decodes' pools of light and the render-on-demand wake below all read this, so an unchanged roster
  // rebuilds nothing and wakes nothing.
  const stations = useStableByKey(stationsProp, JSON.stringify(stationsProp ?? null))
  // The pass readout gives the bird's range in the operator's units.
  const units = useUnits()
  // The needs by their content too: each reading of them is a new map, and most say the same.
  const needs = useStableByKey(needByCall, JSON.stringify([...(needByCall ?? [])]))
  const spots = useMemo(() => prop?.spots ?? [], [prop])
  const wrapRef = useRef<HTMLDivElement>(null)
  const globeRef = useRef<GlobeMethods | undefined>(undefined)
  const poolsRef = useRef<Record<string, LightMesh>>({})
  const linesRef = useRef<Record<string, THREE.Group>>({})
  const fieldsRef = useRef<{ heat?: FieldMesh; aurora?: FieldMesh; flare?: FieldMesh; pca?: FieldMesh }>({})
  const curtainsRef = useRef<LightMesh | null>(null)
  /** The openings' names as last drawn, and the view they were drawn in, for the hover. */
  const wedgeTagsRef = useRef<{ tags: WedgeTag[]; view: WedgeView } | null>(null)
  const satGroupRef = useRef<THREE.Group | null>(null)
  const satMarkersRef = useRef<Record<string, THREE.Object3D>>({})
  // Name-designation sprites, one per drawn bird — moved with their markers.
  const satLabelsRef = useRef<Record<string, THREE.Sprite>>({})
  const bloomRef = useRef<UnrealBloomPass | null>(null)
  // Wake the paused render loop for a moment (see "RENDER ON CHANGE" below). A no-op until the
  // globe is ready, so anything may call it at any time.
  const kickRef = useRef<() => void>(() => {})
  // Draw exactly ONE frame without waking the loop — for a change that is complete the moment it
  // is written (a material opacity, a marker position, a rebuilt pool of light). No-op while awake.
  const frameRef = useRef<() => void>(() => {})
  // When the last such frame was drawn, what the graphics card took for the last few (ms, oldest first), and the way to
  // call off the one being timed: the light's own motion goes by them (`ambientRate`).
  const cardRef = useRef<{ drawnAt: number; took: number[]; stop?: () => void }>({ drawnAt: -Infinity, took: [] })
  const [size, setSize] = useState({ w: 0, h: 0 })
  // On a smaller window both side panels start folded, until the operator opens one.
  const panelsOpen = useEffectiveWidthAtLeast(GLOBE_PANELS_OPEN_PX)
  // Spot hover tooltip (mirrors the 2-D map's .map-hover) — text + wrap-relative position.
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null)
  // Placed by the same `placeHoverCard` the 2-D map uses, in a layout effect for the same
  // reason: the flip and clamp need the card's MEASURED size, and correcting after paint is a
  // visible jump. Shared because the card is literally the same element (.map-hover) — it grew
  // for wall-display reading, and a bigger card is exactly the one that runs off an edge.
  // Cursor-anchored here, unlike the 2-D map: a react-globe HTML spot has no projected centre
  // to anchor to, only the pointer that entered its div.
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
      clear: 12,
    })
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [hover, size.w, size.h])
  const [ready, setReady] = useState(false)
  const [spin, setSpin] = useState(false) // idle auto-rotate; OFF by default (continuous 60fps
  // GPU load on weak/laptop iGPUs); operator-toggleable
  const [nowMs, setNowMs] = useState(() => Date.now())
  // The flare footprint and its per-band rings (flareNow.ts): NOAA's D-RAP grid while it is current,
  // else the analytic field — the same numbers the 2-D map draws, and null below M1.
  // THE REPLAY (replay.ts), the 2-D map's: the last six hours of the sun, the night side and the
  // flare from the GOES trace the fast lane holds; the flare is the analytic field from the replayed
  // flux at the replayed sun (never NOAA's grid). Never saved; a remount is back at now.
  const [replayMs, setReplayMs] = useState<number | null>(null)
  const replayWin = useMemo(() => replayWindow(flareNoaa?.series, nowMs), [flareNoaa, nowMs])
  const replayAt =
    replayMs == null ? null : clampReplay(replayMs, replayWin ?? { loMs: nowMs - REPLAY_SPAN_SECS * 1000, hiMs: nowMs })
  const replayX = useMemo(
    () => (replayAt == null ? null : replayFlux(flareNoaa?.series, replayAt, nowMs)),
    [replayAt, flareNoaa, nowMs],
  )
  // The sky's time (sun light, sun and moon sprites, the greyline): the replay's, else now.
  const skyMs = replayAt ?? nowMs
  const replayAtRef = useRef(replayAt)
  replayAtRef.current = replayAt
  const flareFoot = useMemo(
    () =>
      replayAt != null
        ? flareFootprint(replayAt, replayX?.flux ?? null, null)
        : flareFootprint(nowMs, xrayLong ?? null, flareNoaa?.drap),
    [replayAt, replayX, nowMs, xrayLong, flareNoaa],
  )
  const flareRings = useMemo(() => (flareFoot ? bandRings(flareFoot, skyMs) : []), [flareFoot, skyMs])
  // Self-fetched space-weather feeds (aurora + PCA come from their own polls, like the 2-D map).
  const [nativeAuroraPts, setAuroraPts] = useState<AuroraPoint[]>([])
  const auroraPts=nativeAuroraPts
  // Undefined until the station answers; null is its answer that it has none.
  const [nativePca, setPca] = useState<PcaView | null | undefined>(undefined)
  const pca=nativePca
  const [auroraOval, setAuroraOval] = useState<AuroraOval | null>(null)
  // Undefined until the station answers; null is its answer that it has none.
  const [nativeSats, setSats] = useState<SatView | null | undefined>(undefined)
  const sats=nativeSats
  // ★/All chip state + star-set revision, synced by SAT_CHASE_EVENT. Without
  // these in the sat-scene deps the chip's flip reached the 3-D sky only on
  // the next 30 s poll — the pane beside it had already changed (the "one
  // choice, three surfaces" promise held in storage but not on screen).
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
  const [cqzones, setCqzones] = useState<[number, number][][]>([]) // each zone → boundary lines
  const [nativeWorkedGrids, setWorkedGrids] = useState<{ lat: number; lon: number }[]>([])
  const workedGrids=nativeWorkedGrids
  const [coverageKnown, setCoverageKnown] = useState(false)
  // Toggleable 3-D layers. Default-on mirrors the 2-D map (aurora off by default), and the
  // operator's picks are restored from the per-surface store on mount (#211).
  const [picks, setShow] = useState<GlobeLayers>(() => loadGlobeLayers(showStates))
  // What is drawn: the picks, less the other stations while Only the station you work is on.
  const show = useMemo(() => globeWithoutOthers(picks), [picks])
  // Persist every toggle so the next launch opens the globe you left — the 2-D map's #199
  // behaviour, which the globe was missing.
  useEffect(() => {
    saveGlobeLayers(picks)
  }, [picks])
  // A host that rewrote this surface's record (Connect, when a layout turns a layer on) bumps
  // `layersRev`, and the globe reads its picks again — during render, React's "adjust state when a
  // prop changes" pattern, so the save above never writes the old picks back over the new ones.
  const [seenLayersRev, setSeenLayersRev] = useState(layersRev)
  if (layersRev !== seenLayersRev) {
    setSeenLayersRev(layersRev)
    setShow(loadGlobeLayers(showStates))
  }
  // THE STORM TURNS THE AURORA LAYER ON — the 2-D map's rule (capsNow `auroraStorm`), never saved,
  // and the operator's untick during the storm sticks until it is over.
  const kpFc = useFeed(KP_FORECAST).value ?? null
  const arrival = useFeed(ARRIVAL_OUTLOOK).value ?? null
  // The Kp to warn on (capsNow `kpAlert`), as on the 2-D map.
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
  const auroraAuto = storm && !auroraDismissed && !show.aurora
  const auroraOn = show.aurora || auroraAuto
  const auroraPic = useMemo(() => (auroraOn ? auroraPicture(auroraOval, nowMs) : null), [auroraOn, auroraOval, nowMs])
  // The cap: NOAA's D-RAP grid while current, else the model with its approximate edge.
  // The cap goes at the moment its event stops being held (the shack's `protonEventUntil`), not at
  // the next 60 s tick: one timer wakes the clock then (capsNow `useWakeAt`).
  useWakeAt(heldUntil(pca), setNowMs)
  // NOAA's active regions for the flare chip's sun disc (sunRegions.ts): polled only while the sun or
  // the flare layer is on, drawn only while the shack holds the list, dropped at its own `until`.
  const solarRegions = useFeed(SOLAR_REGIONS, show.sunMoon || show.flare).value ?? null
  useWakeAt(regionsUntil(solarRegions), setNowMs)
  const capPic = useMemo(
    () => (show.pca ? capPicture(pca, flareNoaa?.drap, flareNoaa ? xrayLong ?? null : null, nowMs) : null),
    [show.pca, pca, flareNoaa, xrayLong, nowMs],
  )

  // Measure the container BEFORE paint so the globe is never sized to the whole window
  // (react-globe.gl's default when width/height are undefined) — that was painting over
  // the Connect rails/strip. We also gate the <Globe> render on a real size below.
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const qth = useMemo(() => gridOnEarth(myGrid), [myGrid])

  // THE STATION THE GLOBE FOLLOWS, the 2-D map's own rule (features/mapStation).
  const station = useMapStation(qth, selectedCall, stations ?? NO_STATIONS, prop ?? null)
  const stationCall = station?.call ?? null

  // Opening-sector FILLS (2D↔3D parity): the 2-D map fills each wedge at ~16% alpha;
  // the globe's outline-only sectors read as stray arcs (operator report).
  const wedges = useMemo(() => wedgesOf(prop?.openings), [prop])
  const sectorFills = useMemo(() => {
    if (!qth) return []
    return wedgeFills(qth, wedges).map(({ mode, spans }) => ({ mode, ...fillTriangles(qth, spans, SECTOR_STEP_DEG) }))
  }, [qth, wedges])

  // Spots → globe points (band-colored; green = heard me).
  //
  // ⚠️ CONTENT-KEYED, for the arcs' reason below with more at stake: a spot is a real `div`, and
  // three-globe's HTML layer joins on DATUM IDENTITY — a new array of new objects removes every
  // element from the DOM and builds it again, and the dots are missing until the next drawn
  // frame. App deserialises a whole new propagation snapshot on every poll, so that was the
  // normal case, not the exception (operator: the spots "flickering aggressively").
  //
  // The datum carries ONLY what the dot draws, so the key is the datum itself and no field it
  // reads can be left out of the key (`useStableByKey`'s one hazard). The hover line — the same
  // builder the 2-D map uses, so the two read identically — is looked up LIVE at hover time
  // instead: its age ticks with every poll, so a datum carrying it would either go stale or
  // rebuild every dot on the clock.
  const pointsBuilt = useMemo(
    () =>
      spots.map((s) => ({
        lat: s.lat,
        lng: s.lon,
        call: s.call,
        color: s.heardMe ? GETTING_OUT : bandColor(s.band),
      })),
    [spots],
  )
  const points = useStableByKey(pointsBuilt, JSON.stringify(pointsBuilt))
  // A spark fades with its spot's age, set on the element it has: an age in the datum would build every spark again.
  const sparksRef = useRef({ age: new WeakMap<object, number>(), el: new WeakMap<object, HTMLElement>() })
  useEffect(() => {
    points.forEach((p, i) => {
      const age = spotFade(spots[i].ageSecs)
      sparksRef.current.age.set(p, age)
      sparksRef.current.el.get(p)?.style.setProperty('--age', String(age))
    })
  }, [points, spots])

  // THE SIGNAL LINES from my station: to everyone who reported hearing ME (TX), and, under its own
  // toggle, to everyone I decoded (RX). Fine arcs of light, drawn by features/globeLines.
  //
  // WHICH stations earn a line, the recency gate, the fade and the cap all come from
  // `features/mapPaths`, the same module the 2-D map draws its TX/RX lines from, so the two
  // surfaces cannot drift, and a good run is no spider's web.
  //
  // ⚠️ CONTENT-KEYED, NOT IDENTITY-KEYED. `stations` is a new array on every 300 ms snapshot, and
  // these lines were once the library's arcs, a material each: that memo alone recompiled their
  // shaders ~3×/s with nothing on screen changing (29324da8; 65–72% main thread measured in headless
  // Chrome). They are one mesh with one shader now, so no roster compiles anything; and
  // `useStableByKey` still hands on the previous array until a line's end, direction or strength
  // differs, so a snapshot that changed nothing rebuilds nothing and wakes nothing.
  const signalsBuilt = useMemo(() => {
    const out: SignalLine[] = []
    if (!qth) return out
    // The station the map follows is kept out of the TX fan while its line is drawn: its path is the
    // ribbon (below), both routes, never a TX line over the same ground.
    const tx = show.arcs ? txPaths(spots).filter((p) => !show.paths || p.call.toUpperCase() !== stationCall) : []
    for (const p of tx) out.push({ lat: p.ll.lat, lng: p.ll.lon, rgb: hexRgb(GETTING_OUT), out: true, strength: p.fade })
    if (show.rxarcs) {
      for (const p of rxPaths(stations ?? [], tx)) out.push({ lat: p.ll.lat, lng: p.ll.lon, rgb: hexRgb(PATH_RX), out: false, strength: p.fade })
    }
    return out
  }, [spots, stations, stationCall, qth, show.arcs, show.rxarcs, show.paths])
  const signals = useStableByKey(signalsBuilt, JSON.stringify(signalsBuilt))
  const signalRef = useRef<LineMesh | null>(null)
  /** Set while a line is coming or going: tidies the mesh once the fade is over. */
  const signalTidyRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    if (!signalRef.current && signals.length === 0) return
    const mesh = (signalRef.current ??= lineMesh())
    if (!mesh.parent) g.scene().add(mesh)
    const me = qth ? { lat: qth.lat, lng: qth.lon } : null
    // A line comes and goes softly, by the light's clock; with reduced motion at once. The wake below draws the fade
    // (LINE_FADE is shorter than IDLE_RENDER_MS), and the ambient tick tidies up after it.
    const from = motionReduced() ? null : lightSeconds()
    signalTidyRef.current =
      setLines(mesh, me, signals, from) && from !== null
        ? () => {
            if (lightSince(from, lightSeconds()) < LINE_FADE) return
            signalTidyRef.current = null
            setLines(mesh, me, signals, null)
          }
        : null
  }, [ready, signals, qth])

  // The QTH ping ring — HELD BY ITS DATUM, for the spots' reason (§4/§5 of the render test).
  // three-globe's rings layer joins on DATUM IDENTITY too, and its `onCreateObj` returns a Group
  // with no `__nextRingTime`, so a rebuilt one spawns a ring at radius 0 on the next frame: built
  // inline, this restarted the propagation animation on every render — ~3×/s — and the ping never
  // reached full radius. `qth` is already memoised on `myGrid`, so keying on it is exact: the ring
  // is rebuilt when, and only when, the QTH moves. No `useStableByKey` needed, and no guard on the
  // accessors either — `ringColor` and friends are `triggerUpdate: false` in the shipped layer.
  const rings = useMemo(() => (qth ? [{ lat: qth.lat, lng: qth.lon }] : []), [qth])

  // The globe surface material: NASA's pictures of the Earth (features/globeBasemap.ts) — the Blue
  // Marble as the sphere's colour once it is here (the theme's sea colour until then), and the Black
  // Marble as its glow on the night side. Built here (not via a ref getter — react-globe.gl takes it as
  // a prop) so it's ready before first paint. Lit by the subsolar light set up below: the day side
  // comes up to the picture's own colours under the sun, and the night side is the night picture.
  const globeMat = useMemo(() => {
    const loader = new THREE.TextureLoader()
    // A texture that finishes loading while the render loop is paused must still reach the screen.
    const night = loader.load(earthNightUrl, () => frameRef.current())
    night.colorSpace = THREE.SRGBColorSpace
    const m = new THREE.MeshPhongMaterial({
      color: new THREE.Color(readMapInks().water),
      emissiveMap: night,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: GLOBE_CITY_LIGHTS,
      shininess: 4,
    })
    nightOnlyEmissive(m)
    return m
  }, [])
  const paletteKey = usePaletteKey()
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    let live = true
    void loadDayImage().then((img) => {
      if (!live || !img) return
      const tex = new THREE.Texture(img)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = g.renderer().capabilities.getMaxAnisotropy()
      tex.needsUpdate = true
      globeMat.map?.dispose()
      globeMat.map = tex
      globeMat.color.set('#ffffff')
      globeMat.needsUpdate = true
      frameRef.current()
    })
    return () => {
      live = false
    }
  }, [ready, globeMat])
  useEffect(() => () => globeMat.map?.dispose(), [globeMat])

  // The coast, the borders and the US states as lines a hair above the sphere: 1:50m from afar,
  // 1:10m once the camera is close (with a margin each way, so a wheel step at the edge does not
  // flip it back and forth). The states follow their layer toggle.
  const [lineScale, setLineScale] = useState<BasemapScale>('50m')
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const controls = g.controls() as unknown as THREE.EventDispatcher<Record<string, object>>
    const onChange = () => {
      const alt = g.pointOfView().altitude
      setLineScale((s) => (s === '50m' && alt < GLOBE_TEN_BELOW ? '10m' : s === '10m' && alt > GLOBE_FIFTY_ABOVE ? '50m' : s))
    }
    controls.addEventListener('change', onChange)
    onChange()
    return () => controls.removeEventListener('change', onChange)
  }, [ready])
  // The near plane follows the camera's height (see `globeNear`).
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const controls = g.controls() as unknown as THREE.EventDispatcher<Record<string, object>>
    const cam = g.camera() as THREE.PerspectiveCamera
    const onChange = () => {
      const near = globeNear(g.pointOfView().altitude * 100)
      if (near === cam.near) return
      cam.near = near
      cam.updateProjectionMatrix()
    }
    controls.addEventListener('change', onChange)
    onChange()
    return () => controls.removeEventListener('change', onChange)
  }, [ready])
  const showStatesRef = useRef(show.states)
  showStatesRef.current = show.states
  const baseLinesRef = useRef<THREE.Group | null>(null)
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    let live = true
    let group: THREE.Group | null = null
    void loadBasemap(lineScale).then(() => {
      if (!live) return
      group = globeLines(basemapAt(lineScale), readMapInks())
      group.getObjectByName('states')!.visible = showStatesRef.current
      baseLinesRef.current = group
      g.scene().add(group)
      frameRef.current()
    })
    return () => {
      live = false
      if (group) {
        g.scene().remove(group)
        disposeGlobeLines(group)
        if (baseLinesRef.current === group) baseLinesRef.current = null
      }
    }
  }, [ready, lineScale, paletteKey])
  useEffect(() => {
    const states = baseLinesRef.current?.getObjectByName('states')
    if (states) states.visible = show.states
    frameRef.current()
  }, [show.states])

  // One-time three.js setup once the globe is ready: a subsolar day/night light, a
  // starfield, and bloom. Guarded so a GPU quirk degrades to a
  // plain lit globe rather than a blank panel.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    try {
      // Day/night: a warm directional light at the subsolar point + a low ambient.
      // Replaces globe.gl's camera-following light.
      const sun = new THREE.DirectionalLight(GLOBE_SUN.color, GLOBE_SUN.intensity)
      const ss = subsolarPoint(Date.now())
      const p = g.getCoords(ss.lat, ss.lon, 2)
      sun.position.set(p.x, p.y, p.z)
      // The ambient is low, so the night side is the night picture (the Black Marble's lights) and
      // not a dimmed day.
      g.lights([new THREE.AmbientLight(GLOBE_AMBIENT.color, GLOBE_AMBIENT.intensity), sun])
      // Starfield: a shell of points around the scene (no texture asset needed).
      const N = 1400
      const pos = new Float32Array(N * 3)
      for (let i = 0; i < N; i++) {
        const v = new THREE.Vector3().randomDirection().multiplyScalar(1400 + Math.random() * 600)
        pos.set([v.x, v.y, v.z], i * 3)
      }
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      const stars = new THREE.Points(
        geom,
        new THREE.PointsMaterial({ color: '#cdd9ec', size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.8 }),
      )
      g.scene().add(stars)
      // Bloom so spots/arcs/lights glow. Added ONCE — globe.gl resizes the composer (and this
      // pass) itself whenever the <Globe> width/height change, so this effect must NOT depend on
      // size. Re-running it on every resize stacked a second UnrealBloomPass onto the composer each
      // time (and a second starfield), and stacked bloom compounds the glow into a full brightness
      // blowout — the "globe goes massively bright after resizing the window, and only a 2D↔3D
      // toggle resets it" bug. Size the pass off the live container so the first frame is correct.
      const el = wrapRef.current
      // The threshold sits above the day side's own brightness: on the day picture only the spots,
      // the arcs and the city lights are bright enough to glow, never the land itself.
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(el?.clientWidth || 1, el?.clientHeight || 1),
        0.6,
        0.7,
        GLOBE_BLOOM_THRESHOLD,
      )
      const composer = g.postProcessingComposer()
      composer.addPass(bloom)
      bloomRef.current = bloom
      // Gentle idle auto-rotate speed; the on/off state is driven by the spin effect.
      const controls = g.controls() as { autoRotateSpeed: number }
      controls.autoRotateSpeed = 0.3
      // Remove what we added so a remount / re-ready can never accumulate a second bloom or field.
      return () => {
        try {
          composer.passes = composer.passes.filter((pass) => pass !== bloom)
          bloom.dispose()
          bloomRef.current = null
          g.scene().remove(stars)
          stars.geometry.dispose()
          ;(stars.material as THREE.Material).dispose()
        } catch {
          /* best-effort teardown */
        }
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[Globe3D] cinematic setup skipped:', e)
    }
  }, [ready])

  // Keep the ONE bloom pass matched to the canvas on resize (resize it, never re-add it — that
  // was the brightness-blowout bug). Idempotent, so it's harmless if globe.gl also resizes it.
  useEffect(() => {
    if (size.w > 0 && size.h > 0) bloomRef.current?.setSize(size.w, size.h)
  }, [size.w, size.h])

  // Frame the globe on the QTH once it's ready.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !qth) return
    g.pointOfView({ lat: qth.lat, lng: qth.lon, altitude: 2.2 }, 0)
  }, [ready, qth])

  // The sparks come up as the camera comes down (styles.css `.globe3d-spot`).
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const controls = g.controls() as unknown as THREE.EventDispatcher<Record<string, object>>
    const on = () => wrapRef.current?.style.setProperty('--spark', Math.max(0, Math.min(1, (1 - g.pointOfView().altitude) / 0.5)).toFixed(2))
    controls.addEventListener('change', on)
    on()
    return () => controls.removeEventListener('change', on)
  }, [ready])

  // Drive idle auto-rotate from the operator's spin toggle.
  const spinRef = useRef(spin)
  useEffect(() => {
    spinRef.current = spin
    const g = globeRef.current
    if (!g || !ready) return
    ;(g.controls() as { autoRotate: boolean }).autoRotate = spin
    kickRef.current() // on: keep drawing (see `sleep`); off: draw the settle, then sleep
  }, [ready, spin])

  // ⭐ RENDER ON CHANGE, NOT EVERY FRAME. globe.gl runs requestAnimationFrame forever and renders
  // the bloom composer on every tick: ~76 fps and 238 GL draws/s in headless Chrome with every
  // layer OFF and nothing moving — the tester's "+20% CPU in 3D", on every version. The loop is now
  // PAUSED once the scene has been still for IDLE_RENDER_MS, and resumed by anything that can change
  // a pixel: the controls (drag, wheel zoom, the damping after release), spin, a data change, a
  // resize, a texture arriving (the wake effect below lists the data).
  //
  // TRADEOFF, chosen as the least invasive option: the QTH ping ring FREEZES while the globe is idle
  // and plays whenever it is awake. Keeping it moving means rendering continuously, which is the
  // entire cost; a still ring reads the same. (The signal lines were the library's dashed arcs once
  // and froze the same way: still between changes, racing all in step for IDLE_RENDER_MS at each one.
  // They are the light's now, and move with it: THE LIGHT'S OWN MOTION, below.) Bloom and every layer
  // stay exactly as they were: they only cost anything while a frame is actually being drawn.
  //
  // TWO WAYS TO DRAW. `kick` wakes the loop for IDLE_RENDER_MS, which has to outlast what animates
  // on its own after a change: three-globe's 1 s data-transition tweens (HTML spots, paths), a signal
  // line's fade (LINE_FADE),
  // the 900 ms pass fly-to, and OrbitControls' damping after a release. `frame` draws ONE frame for
  // a change that is complete once written — above all the 1 s breath of an open band, which would
  // otherwise re-wake the loop every second and render continuously by another name.
  //
  // UNSEEN, NOTHING IS DRAWN: the window hidden (minimised, another tab) or the globe out of view. A
  // hidden window keeps its timers on every engine, so the birds still asked for a frame each second,
  // and WebKitGTK keeps animating a hidden window, so a spinning globe drew at full rate; on a software
  // renderer each of those frames is a large share of a core. Unseen, `kick` and `frame` only note that
  // the picture is `behind`, and an awake loop stops. Back in view, a picture that fell behind is drawn
  // (with the settle, for a tween that was under way), and spin turns again.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const controls = g.controls() as unknown as THREE.EventDispatcher<Record<string, object>>
    let timer: number | undefined
    let interacting = false
    let outOfView = false
    let behind = false
    const card = cardRef.current
    const unseen = () => document.hidden || outOfView
    // WAKE ONCE. globe.gl's resumeAnimation() draws its first frame at once — controls.update(), then
    // the render — and records the loop as running only after it. When that update moves the camera
    // (spin just switched on, or the view jumped while asleep), OrbitControls fires 'change', which is
    // `kick`, which resumed again into a loop that still read as stopped; and OrbitControls records the
    // pose it compared against only after 'change' returns, so every nested update fired again, until
    // "Maximum call stack size exceeded". So the loop counts as awake from the moment it is woken.
    // While the globe is up and seen nothing else pauses it (useGlobeWebgl does only as the globe goes).
    let awake = false
    const wake = () => {
      if (awake) return
      awake = true
      g.resumeAnimation()
    }
    const sleep = () => {
      timer = undefined
      if (!interacting && !spinRef.current) {
        awake = false
        g.pauseAnimation()
      }
    }
    const kick = () => {
      if (unseen()) {
        behind = true
        return
      }
      wake()
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(sleep, IDLE_RENDER_MS)
    }
    // A drag holds the loop awake for as long as the pointer is down, however slow it is.
    const onStart = () => {
      interacting = true
      kick()
    }
    const onEnd = () => {
      interacting = false
      kick()
    }
    // globe.gl's resume draws a frame synchronously; pausing straight after cancels the next one —
    // unless that frame moved the camera, and `kick` now holds the loop awake.
    const frame = () => {
      if (unseen()) {
        behind = true
        return
      }
      if (timer !== undefined || interacting || spinRef.current) return
      const t0 = performance.now()
      wake()
      if (timer !== undefined) return
      awake = false
      g.pauseAnimation()
      card.drawnAt = t0
      card.stop ??= whenDrawn(g.renderer().getContext() as WebGL2RenderingContext, () => {
        card.stop = undefined
        card.took = [...card.took, performance.now() - t0].slice(-AMBIENT_FRAMES)
      })
    }
    const onSeenChange = () => {
      if (unseen()) {
        if (timer !== undefined) window.clearTimeout(timer)
        timer = undefined
        if (awake) {
          awake = false
          behind = true
          g.pauseAnimation()
        }
      } else if (behind || spinRef.current) {
        behind = false
        kick()
      }
    }
    // Without IntersectionObserver (an older webview) the window's visibility alone decides.
    const view =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            outOfView = !entries[entries.length - 1].isIntersecting
            onSeenChange()
          })
    if (view && wrapRef.current) view.observe(wrapRef.current)
    document.addEventListener('visibilitychange', onSeenChange)
    controls.addEventListener('start', onStart)
    controls.addEventListener('change', kick)
    controls.addEventListener('end', onEnd)
    kickRef.current = kick
    frameRef.current = frame
    kick()
    return () => {
      view?.disconnect()
      document.removeEventListener('visibilitychange', onSeenChange)
      controls.removeEventListener('start', onStart)
      controls.removeEventListener('change', kick)
      controls.removeEventListener('end', onEnd)
      if (timer !== undefined) window.clearTimeout(timer)
      kickRef.current = () => {}
      frameRef.current = () => {}
      card.stop?.()
      card.stop = undefined
    }
  }, [ready])

  // City-lights on/off from the layers panel (dim the emissive to 0 when off).
  useEffect(() => {
    globeMat.emissiveIntensity = show.lights ? GLOBE_CITY_LIGHTS : 0
    globeMat.needsUpdate = true
  }, [globeMat, show.lights])

  // Keep the day/night light following the sun (~1 min cadence, cheap).
  useEffect(() => {
    if (!ready) return
    const id = setInterval(() => {
      const g = globeRef.current
      if (!g) return
      const sun = g.lights().find((l) => l instanceof THREE.DirectionalLight) as THREE.DirectionalLight | undefined
      if (!sun) return
      const ss = subsolarPoint(replayAtRef.current ?? Date.now())
      const p = g.getCoords(ss.lat, ss.lon, 2)
      sun.position.set(p.x, p.y, p.z)
      frameRef.current()
    }, 60_000)
    return () => clearInterval(id)
  }, [ready])
  // A replay moves the light at once (and back to now when it ends).
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const sun = g.lights().find((l) => l instanceof THREE.DirectionalLight) as THREE.DirectionalLight | undefined
    if (!sun) return
    const ss = subsolarPoint(replayAt ?? Date.now())
    const p = g.getCoords(ss.lat, ss.lon, 2)
    sun.position.set(p.x, p.y, p.z)
    frameRef.current()
  }, [ready, replayAt])

  // Slow clock for the flare field + sun position (60 s, like the 2-D map's tick).
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  // THE SUN AND THE MOON where each is overhead — the light above lights the day side, and these show
  // where the sun and the moon are. Built once when the globe is ready; everything they add they
  // dispose.
  const skyRef = useRef<{ sun: THREE.Sprite; moon: THREE.Sprite } | null>(null)
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const sun = skySprite('sky-sun')
    paintSky(sun, (ctx, size) =>
      drawSun(ctx, size / 2, size / 2, sunDiscOn(size), skyInkNow('--map-sun'), MARKER_HALO),
    )
    const moon = skySprite('sky-moon') // painted with its phase below
    g.scene().add(sun, moon)
    skyRef.current = { sun, moon }
    return () => {
      for (const sp of [sun, moon]) {
        g.scene().remove(sp)
        sp.material.map?.dispose()
        sp.material.dispose()
      }
      skyRef.current = null
    }
  }, [ready])
  // Below the flare gate a C-class flare warms the sun toward orange (the 2-D map's rule, flareNow
  // `sunWarmth`), with the flare layer on: repainted only when the colour changes.
  const sunInk = warmSunInk(skyInkNow('--map-sun'), show.flare && replayAt == null ? sunWarmth(xrayLong) : 0)
  useEffect(() => {
    const sky = skyRef.current
    if (!ready || !sky) return
    paintSky(sky.sun, (ctx, size) => drawSun(ctx, size / 2, size / 2, sunDiscOn(size), sunInk, MARKER_HALO))
    frameRef.current()
  }, [ready, sunInk])

  // PER-BAND FLARE RINGS — each band's 1 dB (dashed, weakened) and 10 dB (solid, out) line round the
  // sub-solar point, in the band's colour, just above the flare's light. One syncLines key per ring;
  // a ring that is gone is cleared by the key it had.
  const flareRingKeys = useRef<string[]>([])
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const keys: string[] = []
    if (show.flare && flareFoot) {
      for (const r of flareRings) {
        const key = `flareRing:${r.band}:${r.db}`
        keys.push(key)
        const line = r.ring.map(([lon, lat]) => [lat, lon] as [number, number])
        syncLines(g, linesRef.current, key, [line], bandColor(r.band), 0.9, true, 0.007, r.db === 1)
      }
    }
    for (const k of flareRingKeys.current) {
      if (!keys.includes(k)) syncLines(g, linesRef.current, k, [], '#000', 0, false)
    }
    flareRingKeys.current = keys
    frameRef.current()
  }, [ready, show.flare, flareFoot, flareRings])

  // Moved on the 60 s clock above, the moon repainted in its phase (lit as it looks from the
  // operator's hemisphere, like the 2-D map's), and shown or hidden with the layer — all written
  // straight into the scene: the ONE-FRAME list below draws it, so a still globe stays asleep.
  useEffect(() => {
    const g = globeRef.current
    const sky = skyRef.current
    if (!g || !ready || !sky) return
    const ss = subsolarPoint(skyMs)
    const sc = g.getCoords(ss.lat, ss.lon, SKY_ALT)
    sky.sun.position.set(sc.x, sc.y, sc.z)
    const moon = moonAt(skyMs)
    const mc = g.getCoords(moon.sublunar.lat, moon.sublunar.lon, SKY_ALT)
    sky.moon.position.set(mc.x, mc.y, mc.z)
    const south = (qth?.lat ?? 0) < 0
    const inks = { lit: skyInkNow('--map-moon-lit'), dark: skyInkNow('--map-moon-dark') }
    paintSky(sky.moon, (ctx, size) =>
      drawMoon(ctx, size / 2, size / 2, moonDiscOn(size), moon.illuminated, moon.waxing !== south, inks, MARKER_HALO),
    )
    sky.sun.visible = show.sunMoon
    sky.moon.visible = show.sunMoon
  }, [ready, skyMs, show.sunMoon, qth])

  // Gated 1 s pulse tick — the 2-D map's pattern: only while a layer that
  // BREATHES is visible and something is actually open, and never for a hidden
  // tab. This is what lets the heat/sector pulses above read live wall time
  // instead of freezing on the 60 s clock.
  const [pulseTick, setPulseTick] = useState(0)
  const hasOpening = (prop?.openings ?? []).length > 0
  const heatPulsing = show.heat && hasOpening
  const sectorsPulsing = show.openings && hasOpening
  const auroraShown = auroraPic?.mode === 'ovation' && auroraPts.length > 0
  useEffect(() => {
    if (!heatPulsing && !sectorsPulsing) return
    const id = setInterval(() => {
      if (document.hidden) return
      setPulseTick((t) => t + 1)
    }, 1_000)
    return () => clearInterval(id)
  }, [heatPulsing, sectorsPulsing])

  // Self-fetch aurora while its layer is on (server caches ~10 min).
  useEffect(() => {
    if (!auroraOn) {
      setAuroraPts([])
      setAuroraOval(null)
      return
    }
    let live = true
    const poll = () =>
      getAurora()
        .then((a) => {
          if (!live) return
          setAuroraPts(a?.points ?? [])
          setAuroraOval(a ?? null)
        })
        .catch(() => {})
    poll()
    const id = setInterval(poll, 600_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [auroraOn])

  // Self-fetch PCA while its layer is on (~5 min).
  useEffect(() => {
    if (!show.pca) {
      setPca(undefined)
      return
    }
    let live = true
    const poll = () =>
      getPca()
        .then((p) => live && setPca(p))
        .catch(() => {})
    poll()
    const id = setInterval(poll, 300_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [show.pca])

  // Ionosonde MUF (measured stations), as pools of light.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    syncPools(g, poolsRef.current, 'muf', show.muf ? (muf ?? []).filter((m) => m.mufMhz != null).map((m) => ({ lat: m.lat, lng: m.lon, rgb: mufRgb(m.mufMhz as number), power: 0.4, reach: 2.6 })) : [], 0.008)
  }, [ready, show.muf, muf])

  // THE BLACKOUTS, soft layers too (features/globeFields `washField`), under everything heard: a flare's D-RAP absorption on
  // the sunlit side, only during an M/X flare (NOAA's grid while it is current, else the analytic field: `flareFoot`,
  // flareNow.ts), and the proton polar caps.
  const flareWash = useMemo(() => (show.flare ? (flareFoot?.field ?? []) : []).map((f) => ({ lat: f.lat, lng: f.lon, rgb: inkRgb(flareInk(f.haf)) })), [show.flare, flareFoot])
  const capWash = useMemo(() => (show.pca ? (capPic?.points ?? []) : []).map((c) => ({ lat: c.lat, lng: c.lon, rgb: inkRgb(capInk(c.db30)) })), [show.pca, capPic])
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    for (const [key, wash, alt] of [['flare', flareWash, 0.0015], ['pca', capWash, 0.002]] as const) {
      const was = fieldsRef.current[key]
      if (was) was.visible = wash.length > 0
      if (wash.length > 0) setField((fieldsRef.current[key] ??= addField(g, fieldMesh(key, alt, -3))), washField(wash))
    }
    frameRef.current()
  }, [ready, flareWash, capWash])

  // THE HEAT AND THE AURORA, soft layers (features/globeFields): pictures over the ground, capped, never points added up.
  // The band heat: each spot warms the ground round it in its band's color, by its age and whether the
  // band is open, as on the 2-D map; the breath is the 1 s effect below.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const on = show.heat && spots.length > 0
    if (fieldsRef.current.heat) fieldsRef.current.heat.visible = on
    if (!on) return
    const openBands = new Set((prop?.openings ?? []).map((o) => o.band))
    const mesh = (fieldsRef.current.heat ??= addField(g, fieldMesh('heat', 0.0025, -2, HEAT_SPREAD)))
    setField(
      mesh,
      heatField(
        spots.map((s) => {
          const ageMin = s.ageSecs / 60
          const fade = ageMin < 10 ? 1 : ageMin < 30 ? 0.55 : 0.25
          return { lat: s.lat, lng: s.lon, rgb: hexRgb(s.heardMe ? GETTING_OUT : bandColor(s.band)), weight: fade * (openBands.has(s.band) ? 1 : 0.55) }
        }),
      ),
    )
    mesh.visible = true
  }, [ready, show.heat, spots, prop])
  // The aurora: only while OVATION is the picture (capsNow `auroraPicture`), in the color of the storm
  // now (alertColors `auroraInk`); its shimmer is the 1 s effect below.
  const stormG = stormLevels(kn, arrival).kp
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    if (fieldsRef.current.aurora) fieldsRef.current.aurora.visible = auroraShown
    if (!auroraShown) return
    const mesh = (fieldsRef.current.aurora ??= addField(g, fieldMesh('aurora', 0.01, -1)))
    setField(mesh, auroraField(auroraPts))
    mesh.visible = true
    const curtains = (curtainsRef.current ??= curtainMesh())
    if (!curtains.parent) g.scene().add(curtains)
    setCurtains(curtains, auroraPts)
  }, [ready, auroraShown, auroraPts])
  useEffect(() => {
    if (curtainsRef.current) curtainsRef.current.visible = auroraShown
  }, [auroraShown, auroraPts])
  // THE LIGHT'S LOOK: the curtains' colors and height by the storm now, and the moment all the light stands at. With
  // reduced motion that moment never moves.
  const lightLook = useCallback(() => {
    const now = motionReduced() ? 0 : lightSeconds()
    const g = Math.max(0, Math.min(5, Math.floor(stormGRef.current) || 0))
    const inks = auroraCurtainInks(g)
    if (curtainsRef.current) lookCurtains(curtainsRef.current, { hem: inkRgb(inks.hem), low: inkRgb(inks.low), top: inkRgb(inks.top), tall: CURTAIN_TALL[g] }, now)
    for (const m of Object.values(poolsRef.current)) m.material.uniforms.time.value = now
  }, [])
  const stormGRef = useRef(stormG)
  useEffect(() => {
    stormGRef.current = stormG
    lightLook()
  }, [stormG, auroraPts, lightLook])
  // THE LIGHT'S OWN MOTION, slow and slight: a few uniform writes and ONE frame, at most AMBIENT_RATES[0] times a
  // second, and only while some light is on the globe, the window is seen and motion is wanted. Each such frame is
  // the whole scene and its bloom, and on a computer without a real graphics card the processor draws it, at the cost
  // of everything else: so the rate goes by what the card took for the last few (`ambientRate`), no frame is asked for
  // while it is still at one, and a frame drawn anyway since the last tick (an open band's breath) takes this one's place.
  useEffect(() => {
    if (!ready) return
    const card = cardRef.current
    let seen = card.drawnAt
    let id: number | undefined
    const tick = () => {
      const rate = ambientRate(card.took)
      const gap = rate > 0 ? 1000 / rate : AMBIENT_RETRY_MS
      id = window.setTimeout(tick, gap)
      const lit = curtainsRef.current?.visible || signalRef.current?.visible || Object.values(poolsRef.current).some((m) => m.visible)
      if (!lit || document.hidden || motionReduced()) return
      signalTidyRef.current?.()
      if (rate > 0) lightLook()
      // The swell along a signal line travels: at one frame a second it would hop, so it moves only at the fast rate.
      if (rate >= AMBIENT_RATES[0] && signalRef.current) signalRef.current.material.uniforms.time.value = lightSeconds()
      if (!card.stop && card.drawnAt === seen) frameRef.current()
      seen = card.drawnAt
    }
    tick()
    return () => window.clearTimeout(id)
  }, [ready, lightLook])

  // THE EDGES — the aurora oval's equatorward edge (OVATION's own, only while it is current) and the
  // polar cap's approximate edge (dashed, beside the model's shading only), as line groups like the
  // flare rings: no new WebGL context, redrawn only when the picture changes.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const flip = (line: [number, number][]) => line.map(([lon, lat]) => [lat, lon] as [number, number])
    const aurora = auroraPic?.mode === 'ovation' ? auroraPic.edge : []
    syncLines(g, linesRef.current, 'auroraEdge', aurora.map(flip), inkCss(auroraEdgeInk(stormG)), 0.9, auroraOn && aurora.length > 0, 0.011)
    const cap = capPic?.edge && capPic.points.length > 0 ? capPic.edge : []
    syncLines(g, linesRef.current, 'capEdge', cap.map(flip), inkCss(CAP_EDGE_INK), 0.9, show.pca && cap.length > 0, 0.01, true)
    frameRef.current()
  }, [ready, auroraOn, auroraPic, stormG, show.pca, capPic])

  // THE BREATH — the only per-second work: a few material writes, no geometry,
  // no rebuild. The heat dims/brightens and the opening wedges pulse, exactly
  // like the 2-D map's, while the heavy overlay
  // effects above stay on their own (60 s / data-driven) cadences.
  useEffect(() => {
    if (!ready) return
    const now = Date.now()
    const { heat, aurora } = fieldsRef.current
    if (heat) heat.material.uniforms.strength.value = heatPulsing ? heatPulse(now) : 1
    if (aurora) setAurora(aurora, inkColor(auroraInk(stormG)))
    const sector = sectorPulse(now)
    for (const [key, grp] of Object.entries(linesRef.current)) {
      if (!key.startsWith('openings-')) continue
      grp.traverse((o) => {
        const m = (o as THREE.Line).material as THREE.LineBasicMaterial | undefined
        if (m && 'opacity' in m) m.opacity = sector
      })
    }
  }, [ready, pulseTick, heatPulsing, stormG, auroraShown])

  // ── Pass mode ───────────────────────────────────────────────────────────────
  // Self-POLLED rather than taken as a prop: this component's parents are owned
  // elsewhere, and self-fetching is already the pattern here (aurora, PCA,
  // satellites). 2 s matches the Satellites section and the rotor strip; the
  // backend's track loop ticks every 3 s, so nothing is missed — and nothing is
  // invented between ticks, which is why the bird's position is never
  // interpolated: it moves when the tracker says it moved.
  const [nativePass, setPass] = useState<SatTrackStatus | null>(null)
  const pass=nativePass
  const passRef = useRef<SatTrackStatus | null>(null)
  useEffect(() => {
    if (!show.pass) {
      passRef.current = null
      setPass(null)
      return
    }
    let live = true
    const poll = () =>
      getSatTrackStatus()
        .then((t) => {
          if (!live) return
          passRef.current = t
          setPass(t)
        })
        .catch(() => {})
    poll()
    const id = setInterval(poll, 2_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [show.pass])

  // The pass the globe DRAWS: the scene lights up at AOS and goes dark at LOS.
  // Before then there is no look angle and no measured range — the bird is
  // below the horizon, and the backend says so by reporting them ABSENT rather
  // than zero, so there is nothing here to guess at. ("armed" is also
  // deliberately hands-off: the operator still owns the rotor and the bird can
  // be hours out.) Narrowed once here rather than re-checked at each use.
  const livePass = useMemo(() => {
    if (!pass) return null
    const { satAzDeg, satElDeg, rangeKm } = pass
    if (satAzDeg == null || satElDeg == null || rangeKm == null) return null
    return { ...pass, satAzDeg, satElDeg, rangeKm }
  }, [pass])
  // Both stable ACROSS polls (a pass never changes bird or AOS mid-flight), so
  // the effects keyed on them don't rebuild every 2 s.
  const passBirdKey = livePass ? livePass.name.trim().toUpperCase() : null
  const passKey = livePass ? `${livePass.name}|${livePass.aosUnix}` : null

  // Self-fetch satellites while the layer is on — or while a pass is tracked,
  // which needs the tracked bird's ground track for its orbit arc (~30 s, like
  // the 2-D map).
  const needSats = show.sats || passBirdKey != null
  useEffect(() => {
    if (!needSats) {
      setSats(undefined)
      return
    }
    let live = true
    const poll = () =>
      getSatellites()
        .then((s) => live && setSats(s))
        .catch(() => {})
    poll()
    const id = setInterval(poll, 30_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [needSats])

  // Build the satellite scene: a REAL 3-D orbit per bird (the ground track lifted to its
  // orbital altitude), a footprint ring on the surface, and a live marker. This is the
  // 3-D-native payoff — 2-D could only show a flat ground track.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !show.sats || !sats) return
    // ★-only filter — the Passes-pane chip's choice, ONE surface-scoped key
    // shared with the 2-D map (zero stars = filter inert, all birds show).
    // satFav/satChaseRev in the deps make a chip flip or star toggle rebuild
    // NOW, not on the next 30 s poll.
    const chaseKeys = satChaseKeys()
    const shownBirds = satFav ? filterSatsToChased(sats.birds, chaseKeys) : sats.birds
    const group = new THREE.Group()
    const markers: Record<string, THREE.Object3D> = {}
    const labels: Record<string, THREE.Sprite> = {}
    for (const bird of shownBirds) {
      // The tracked bird belongs to the pass scene below, which draws its own
      // arc, footprint and marker. Drawing it here too would put two identical
      // lines at exactly the same radius — the coplanar-surface flicker this
      // file has already been bitten by twice (see `globeNear`).
      if (passBirdKey && bird.name.trim().toUpperCase() === passBirdKey) continue
      const alt = bird.altKm / EARTH_KM
      // Orbit line: the ground track lifted to orbital altitude.
      const pts = bird.track.map(([, la, lo]) => {
        const c = g.getCoords(la, lo, alt)
        return new THREE.Vector3(c.x, c.y, c.z)
      })
      if (pts.length > 1) {
        group.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: '#7ad0ff', transparent: true, opacity: 0.55 }),
          ),
        )
      }
      // Footprint ring (radio horizon) on the surface.
      const fp: THREE.Vector3[] = []
      for (let b = 0; b <= 360; b += 15) {
        const d = destinationPoint({ lat: bird.lat, lon: bird.lon }, b, bird.footprintKm)
        const c = g.getCoords(d.lat, d.lon, 0.002)
        fp.push(new THREE.Vector3(c.x, c.y, c.z))
      }
      group.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(fp),
          new THREE.LineBasicMaterial({ color: '#7ad0ff', transparent: true, opacity: 0.28 }),
        ),
      )
      // Live marker at the sat's current position + altitude.
      const c = g.getCoords(bird.lat, bird.lon, alt)
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(1.6, 10, 10),
        new THREE.MeshBasicMaterial({ color: '#eaffff' }),
      )
      marker.position.set(c.x, c.y, c.z)
      markers[bird.name] = marker
      group.add(marker)
      // Designation label riding just above the marker — the pass label's
      // sprite idiom (textSprite + alt offset); teal = chased. (The 2-D map's
      // labels are uniform --text ink — only the MARKERS share the teal/slate
      // chased coding across surfaces.)
      const label = textSprite(
        bird.name,
        isSatChased(bird.name, bird.norad, chaseKeys) ? '#5eead4' : 'rgba(203, 213, 225, 0.95)',
      )
      const lc = g.getCoords(bird.lat, bird.lon, alt + 0.03)
      label.position.set(lc.x, lc.y, lc.z)
      labels[bird.name] = label
      group.add(label)
    }
    g.scene().add(group)
    satGroupRef.current = group
    satMarkersRef.current = markers
    satLabelsRef.current = labels
    // Cleanup-return, the pass-scene idiom above: dispose-at-next-run leaked
    // the LAST group on unmount (every 3-D→2-D toggle stranded N 256×48 canvas
    // textures), and its sprite-only material branch leaked the two line
    // materials + marker material per bird on every 30 s rebuild.
    return () => {
      g.scene().remove(group)
      group.traverse((o) => {
        const obj = o as unknown as {
          isSprite?: boolean
          geometry?: THREE.BufferGeometry
          material?: THREE.Material & { map?: THREE.Texture | null }
        }
        // Sprites SHARE one module-level geometry inside three.js — disposing it
        // would break every other sprite on the globe (the opening labels). Only
        // the material and its canvas texture are ours to free.
        if (!obj.isSprite) obj.geometry?.dispose?.()
        obj.material?.map?.dispose?.()
        obj.material?.dispose?.()
      })
      satGroupRef.current = null
      satMarkersRef.current = {}
      satLabelsRef.current = {}
    }
  }, [ready, sats, show.sats, passBirdKey, satFav, satChaseRev])

  // Animate the sat markers along their tracks each second (real-time motion between polls).
  useEffect(() => {
    if (!show.sats || !sats) return
    const id = setInterval(() => {
      const g = globeRef.current
      if (!g) return
      const now = Date.now() / 1000
      for (const bird of sats.birds) {
        // Filtered-out birds (★-only view) simply have no marker to move.
        const marker = satMarkersRef.current[bird.name]
        if (!marker) continue
        const pos = satPosAt(bird.track, now)
        if (!pos) continue
        const c = g.getCoords(pos.lat, pos.lon, bird.altKm / EARTH_KM)
        marker.position.set(c.x, c.y, c.z)
        const label = satLabelsRef.current[bird.name]
        if (label) {
          const lc = g.getCoords(pos.lat, pos.lon, bird.altKm / EARTH_KM + 0.03)
          label.position.set(lc.x, lc.y, lc.z)
        }
      }
      frameRef.current() // the birds moved — draw them there
    }, 1000)
    return () => clearInterval(id)
  }, [show.sats, sats])

  // THE PASS SCENE: orbit arc ahead/behind, footprint, sight line, bird.
  // Rebuilt on each status poll — that rebuild IS the motion, and it is the only
  // motion: nothing here breathes on a clock of its own (the shared pulse in
  // features/pulse.ts exists precisely because a decorative pulse on the wrong
  // clock froze once already). Everything this adds it also disposes —
  // geometry AND material, including the label's canvas texture.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !qth || !livePass) return
    const vec = (la: number, lo: number, alt: number) => {
      const c = g.getCoords(la, lo, alt)
      return new THREE.Vector3(c.x, c.y, c.z)
    }
    const b = birdFromLook(qth, livePass.satAzDeg, livePass.satElDeg, livePass.rangeKm)
    const satAlt = b.altKm / EARTH_KM
    const satVec = vec(b.lat, b.lon, satAlt)
    const qthVec = vec(qth.lat, qth.lon, 0.002)
    const group = new THREE.Group()

    // 1. THE ORBIT ARC, behind and ahead — the same per-minute ground track the
    //    satellite layer lifts to orbital altitude, split at now: solid behind,
    //    dashed ahead, so the direction of travel reads. (The 2-D map draws the
    //    trail solid and the projection dashed; the two surfaces must agree.)
    const bird = sats?.birds.find((x) => x.name.trim().toUpperCase() === passBirdKey)
    if (bird) {
      const trackAlt = bird.altKm / EARTH_KM
      const nowSec = Date.now() / 1000
      const behind = bird.track
        .filter(([t]) => t <= nowSec)
        .map(([, la, lo]) => vec(la, lo, trackAlt))
      behind.push(satVec) // the trail ends AT the bird, not at the last sample
      const ahead = [
        satVec,
        ...bird.track.filter(([t]) => t > nowSec).map(([, la, lo]) => vec(la, lo, trackAlt)),
      ]
      if (behind.length > 1) {
        group.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(behind),
            new THREE.LineBasicMaterial({ color: PASS_TRACK, transparent: true, opacity: 0.35 }),
          ),
        )
      }
      if (ahead.length > 1) {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(ahead),
          new THREE.LineDashedMaterial({
            color: PASS_TRACK,
            transparent: true,
            opacity: 0.9,
            dashSize: 1.8,
            gapSize: 1.2,
          }),
        )
        line.computeLineDistances() // dashes are measured in world units, not vertices
        group.add(line)
      }
    }

    // 2. THE FOOTPRINT — the bird's radio horizon on the surface, the same ring
    //    the satellite layer draws, at its live sub-point. Its own radius (0.003)
    //    because the range rings sit at 0.002 and two rings at one radius is the
    //    coplanar flicker again.
    const fpKm = bird?.footprintKm ?? EARTH_KM * Math.acos(EARTH_KM / (EARTH_KM + b.altKm))
    const fp: THREE.Vector3[] = []
    for (let brg = 0; brg <= 360; brg += 6) {
      const d = destinationPoint({ lat: b.lat, lon: b.lon }, brg, fpKm)
      fp.push(vec(d.lat, d.lon, 0.003))
    }
    group.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(fp),
        new THREE.LineBasicMaterial({ color: PASS_TRACK, transparent: true, opacity: 0.45 }),
      ),
    )

    // 3. THE SIGHT LINE — QTH → bird, straight through the sky. This is the
    //    range number drawn: it stretches as the bird sets and shortens toward
    //    TCA. A 1 px line disappears over a busy sphere, so a slim additive beam
    //    (narrow at the antenna, wider at the bird) carries it; both are warm and
    //    solid against the orbit's cool dashed teal, and it is the only line on
    //    the globe that leaves the surface.
    group.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([qthVec, satVec]),
        new THREE.LineBasicMaterial({ color: PASS_LOS, transparent: true, opacity: 0.95 }),
      ),
    )
    const dir = new THREE.Vector3().subVectors(satVec, qthVec)
    const beam = new THREE.Mesh(
      // Cylinders are built along +Y: radiusTop is the BIRD end, radiusBottom the
      // antenna end, and the quaternion below swings that axis onto the ray.
      new THREE.CylinderGeometry(0.9, 0.22, dir.length(), 6, 1, true),
      new THREE.MeshBasicMaterial({
        color: PASS_LOS,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    )
    beam.position.copy(qthVec).addScaledVector(dir, 0.5)
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
    group.add(beam)

    // 4. THE BIRD, at satAzDeg/satElDeg — where it IS, never where the antenna
    //    was commanded.
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(2, 12, 12),
      new THREE.MeshBasicMaterial({ color: '#eaffff' }),
    )
    marker.position.copy(satVec)
    group.add(marker)
    const label = textSprite(livePass.name, PASS_TRACK)
    label.position.copy(vec(b.lat, b.lon, satAlt + 0.03))
    group.add(label)

    g.scene().add(group)
    return () => {
      g.scene().remove(group)
      group.traverse((o) => {
        const obj = o as unknown as {
          isSprite?: boolean
          geometry?: THREE.BufferGeometry
          material?: THREE.Material & { map?: THREE.Texture | null }
        }
        // Sprites SHARE one module-level geometry inside three.js — disposing it
        // would break every other sprite on the globe (the opening labels). Only
        // the material and its canvas texture are ours to free.
        if (!obj.isSprite) obj.geometry?.dispose?.()
        obj.material?.map?.dispose?.()
        obj.material?.dispose?.()
      })
    }
  }, [ready, qth, livePass, passBirdKey, sats])

  // Frame the QTH and the bird together when a pass STARTS (or the tracked bird
  // changes): aim the camera at the great-circle midpoint, once. Keyed on the
  // PASS, not on the position — re-aiming every poll would fight the operator,
  // who is free to spin and zoom for the rest of the pass.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !qth || !passKey) return
    const p = passRef.current
    if (!p) return
    const { satAzDeg, satElDeg, rangeKm } = p
    if (satAzDeg == null || satElDeg == null || rangeKm == null) return
    const b = birdFromLook(qth, satAzDeg, satElDeg, rangeKm)
    // Half the ground arc along the same bearing IS the great-circle midpoint.
    const mid = destinationPoint(qth, satAzDeg, b.groundKm / 2)
    g.pointOfView({ lat: mid.lat, lng: mid.lon, altitude: PASS_ALT }, 900)
  }, [ready, qth, passKey])

  // CQ-zone boundaries (self-fetch the bundled GeoJSON while the layer is on).
  useEffect(() => {
    if (!show.cqzones) {
      setCqzones([])
      return
    }
    let live = true
    fetch(cqzonesUrl)
      .then((r) => r.json())
      .then((gj: { features?: { geometry: { type: string; coordinates: unknown } }[] }) => {
        if (!live) return
        const lines: [number, number][][] = []
        for (const f of gj.features ?? []) {
          const geom = f.geometry
          const polys =
            geom.type === 'MultiPolygon'
              ? (geom.coordinates as [number, number][][][])
              : geom.type === 'Polygon'
                ? [geom.coordinates as [number, number][][]]
                : []
          for (const poly of polys) for (const ring of poly) lines.push(ring.map(([lo, la]) => [la, lo]))
        }
        setCqzones(lines)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [show.cqzones])

  // My coverage: worked 4-char grids from the log (self-fetch while the layer is on).
  useEffect(() => {
    if (!show.coverage) {
      setWorkedGrids([])
      setCoverageKnown(false)
      return
    }
    let live = true
    logSource()
      .ask({ kind: 'workedGrids' })
      .then((grids) => {
        if (!live) return
        const pts: { lat: number; lon: number }[] = []
        for (const gr of grids) {
          const ll = gridToLatLon(gr)
          if (ll) pts.push({ lat: ll.lat, lon: ll.lon })
        }
        setWorkedGrids(pts)
        setCoverageKnown(true)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [show.coverage])

  // Sync the cartographic line/point overlays (range rings, CQ zones, coverage).
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    const ringLines: [number, number][][] = []
    if (show.rings && qth) {
      for (const km of [1000, 3000, 5000, 10000]) {
        const gc = rangeRing(qth, km) as unknown as { coordinates?: [number, number][][] }
        const ring = gc.coordinates?.[0]
        if (ring) ringLines.push(ring.map(([lo, la]) => [la, lo]))
      }
    }
    syncLines(g, linesRef.current, 'rings', ringLines, '#4ea1ff', 0.4, show.rings)
    syncLines(g, linesRef.current, 'cqzones', cqzones, '#e0a94d', 0.5, show.cqzones)
    // Greyline: the day/night terminator = a circle 90° (a quarter of the globe) from the
    // subsolar point, in the 2-D map's warm gold. Follows the sun via the nowMs tick.
    const greylineLines: [number, number][][] = []
    if (show.greyline) {
      const ss = subsolarPoint(skyMs)
      const QUARTER_KM = (EARTH_KM * Math.PI) / 2
      const circle: [number, number][] = []
      for (let b = 0; b <= 360; b += 4) {
        const d = destinationPoint(ss, b, QUARTER_KM)
        circle.push([d.lat, d.lon])
      }
      greylineLines.push(circle)
    }
    syncLines(g, linesRef.current, 'greyline', greylineLines, '#ffc86e', 0.75, show.greyline, 0.004)
    // Opening sectors: a mode-colored outline round each wedge (tropo amber / Es green / aurora
    // violet / F2 cyan), the 2-D map's own (features/openingWedges). One syncLines key per mode so
    // each keeps its own color; a mode that has gone is cleared. The names are drawn on the canvas
    // over the globe (below).
    const outlines = new Map<string, [number, number][][]>()
    for (const key of Object.keys(linesRef.current)) if (key.startsWith('openings-')) outlines.set(key.slice('openings-'.length), [])
    if (show.openings && qth) {
      for (const w of wedges) {
        const { mode } = w.opening
        outlines.set(mode, [...(outlines.get(mode) ?? []), wedgeRing(qth, w).map(([lon, lat]) => [lat, lon] as [number, number])])
      }
    }
    for (const [mode, lines] of outlines) {
      syncLines(
        g,
        linesRef.current,
        `openings-${mode}`,
        lines,
        openingModeColor(mode),
        // Steady level at build time; the 1 s animation effect above breathes
        // it (the 2-D map's wedges pulse, and the parity contract this file
        // states for labels applies to the pulse too).
        0.9,
        lines.length > 0,
        SECTOR_ALT,
      )
    }
    // My coverage: a faint wash over every grid square worked.
    syncPools(g, poolsRef.current, 'coverage', show.coverage ? workedGrids.map((w) => ({ lat: w.lat, lng: w.lon, rgb: [0.1, 0.24, 0.46] as RGB, power: 0.16, reach: 1.9 })) : [], 0.001, 0)
  }, [ready, nowMs, skyMs, qth, show.rings, show.cqzones, show.coverage, show.greyline, show.openings, cqzones, workedGrids, wedges])

  // The openings' fills, in the scene as our own meshes (`fillTriangles` says why not the library's polygons).
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !show.openings) return
    const scene = g.scene()
    const meshes = sectorFills.map(({ mode, at, index }) => {
      const geometry = new THREE.BufferGeometry().setFromPoints(at.map((ll) => {
        const c = g.getCoords(ll.lat, ll.lon, SECTOR_ALT)
        return new THREE.Vector3(c.x, c.y, c.z)
      }))
      geometry.setIndex(index)
      const mesh = new THREE.Mesh(geometry, wedgeMaterial(mode))
      mesh.name = `openingFill:${mode}`
      scene.add(mesh)
      return mesh
    })
    return () => {
      for (const mesh of meshes) {
        scene.remove(mesh)
        mesh.geometry.dispose()
      }
    }
  }, [ready, sectorFills, show.openings])

  // THE BEAM HEADING (features/beamHeading): the rotator's bearing as a great circle on a thin dark edge, and the
  // beam's two sides dashed, a hair under the path ribbon.
  const beamAz = useBeamHeading(show.beam)
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !qth || beamAz == null) return
    const { heading, sides } = beamLines(qth, beamAz)
    const { ink, px, sidePx, edgeInk, edgeAlpha, edgePx } = BEAM_LINE
    const asLatLng = (line: { lat: number; lon: number }[]) => line.map((p) => [p.lat, p.lon] as [number, number])
    const store = linesRef.current
    syncLines(g, store, 'beam-edge', [asLatLng(heading)], edgeInk, edgeAlpha, true, BEAM_ALT - 0.0003, false, px + 2 * edgePx)
    syncLines(g, store, 'beam', [asLatLng(heading)], ink, 0.95, true, BEAM_ALT, false, px)
    syncLines(g, store, 'beam-sides', sides.map(asLatLng), ink, 0.9, true, BEAM_ALT, true, sidePx, [2.6, 1.6])
    return () => {
      for (const key of ['beam-edge', 'beam', 'beam-sides']) syncLines(g, store, key, [], '#000', 0, false)
    }
  }, [ready, qth, beamAz])

  // The path ribbon of the station the globe follows (features/pathRibbon — the 2-D map draws the same lines):
  // the short path solid and the long path dashed, in their modelled reliability inks on the band
  // in focus, the polar-cap and grey-line stretches over them, and a bearing label for each at the
  // QTH end. Keyed by the station's coordinates, not the
  // 300 ms snapshot's arrays; the cleanup removes and disposes every line, material and label it
  // added, before the next build and before the globe lets go of its context.
  const selLat = station?.ll?.lat ?? null
  const selLon = station?.ll?.lon ?? null
  // The path outlook is the selection's: a line to anyone else is drawn without its inks.
  const stationOutlook = station?.isSelection ? outlook : null
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready || !qth || !show.paths || selLat == null || selLon == null) return
    const rib = ribbonFor(qth, { lat: selLat, lon: selLon }, stationOutlook, activeBand)
    const asLatLng = (pts: { lat: number; lon: number }[]) =>
      pts.map((p) => [p.lat, p.lon] as [number, number])
    const keys: string[] = []
    for (const l of rib.lines) {
      const key = l.route === 'short' ? 'path-sp' : 'path-lp'
      const dashed = l.route === 'long'
      keys.push(key)
      syncLines(g, linesRef.current, key, [asLatLng(l.points)], ribbonInk(l.ink), 0.95, true, PATH_ALT, dashed, PATH_PX[l.route])
      for (const [kind, ink] of GLOBE_STRETCHES) {
        const parts = l.stretches.filter((st) => st.kind === kind).map((st) => asLatLng(st.points))
        const k = `${key}-${kind}`
        keys.push(k)
        syncLines(g, linesRef.current, k, parts, ink, 1, parts.length > 0, PATH_ALT + 0.001, dashed, PATH_PX[l.route] + STRETCH_PX)
      }
    }
    const scene = g.scene()
    const labels = rib.lines.map((l) => {
      const pos = g.getCoords(l.labelAt.lat, l.labelAt.lon, 0.03)
      const sp = textSprite(l.label, ribbonInk(l.ink))
      sp.scale.set(...RIBBON_LABEL_SCALE, 1)
      sp.position.set(pos.x, pos.y, pos.z)
      scene.add(sp)
      return sp
    })
    frameRef.current()
    return () => {
      for (const k of keys) syncLines(g, linesRef.current, k, [], '#000', 0, false)
      for (const sp of labels) {
        scene.remove(sp)
        sp.material.map?.dispose()
        sp.material.dispose()
      }
      frameRef.current()
    }
  }, [ready, qth, selLat, selLon, stationOutlook, activeBand, show.paths])

  // My decodes, the spots and the DXpeditions as pools of light.
  useEffect(() => {
    const g = globeRef.current
    if (!g || !ready) return
    // MY DECODES, as light: every grid square with a station heard in it holds a pool, brighter the more are heard
    // there, and over it a pool in the color of the strongest need among them. An old station counts for less, and the
    // freshest one decides how bright its pool is.
    const cells = new Map<string, { lat: number; lng: number; n: number; age: number; fresh: number; need: number; needAge: number }>()
    if (show.decodes) {
      for (const st of stations ?? []) {
        const ll = st.grid ? gridToLatLon(st.grid) : null
        if (!ll) continue
        const key = st.grid!.slice(0, 4).toUpperCase()
        const c = cells.get(key) ?? { lat: ll.lat, lng: ll.lon, n: 0, age: 0, fresh: 0, need: NEED_ORDER.length, needAge: 0 }
        const age = presenceFade(st.presence)
        c.n += age
        c.age = Math.max(c.age, age)
        if (!st.worked) c.fresh++
        const tag = needs?.get(st.call.toUpperCase())
        const rank = tag ? NEED_ORDER.indexOf(tag) : -1
        if (rank >= 0 && rank <= c.need) {
          c.needAge = rank < c.need ? age : Math.max(c.needAge, age)
          c.need = rank
        }
        cells.set(key, c)
      }
    }
    const heard: Pool[] = []
    const needed: Pool[] = []
    for (const c of cells.values()) {
      const many = Math.min(1, Math.log1p(c.n) / Math.log1p(30))
      heard.push({ lat: c.lat, lng: c.lng, rgb: c.fresh ? HEARD_RGB : WORKED_RGB, power: (0.12 + 0.2 * many) * c.age, reach: 2.4 + 0.4 * many })
      const hex = c.need < NEED_ORDER.length ? needColor(NEED_ORDER[c.need]) : null
      if (hex && NEED_ORDER[c.need] !== 'Confirm') needed.push({ lat: c.lat, lng: c.lng, rgb: hexRgb(hex), power: 0.5 * c.needAge, reach: 1.9 })
    }
    syncPools(g, poolsRef.current, 'heard', heard, 0.003, 1)
    syncPools(g, poolsRef.current, 'needed', needed, 0.0034, 2)
    // THE SPOTS' light: each a small pool in its band's color; the spark that is the single station is its own element.
    // Many on one place are one pool, brighter: laid over each other they would fill up to a flat disc.
    const places = new Map<string, { lat: number; lng: number; hex: string; n: number; age: number }>()
    for (const sp of show.spots ? spots : []) {
      const hex = sp.heardMe ? GETTING_OUT : bandColor(sp.band)
      const key = `${sp.lat.toFixed(1)},${sp.lon.toFixed(1)},${hex}`
      const at = places.get(key) ?? { lat: sp.lat, lng: sp.lon, hex, n: 0, age: 0 }
      const age = spotFade(sp.ageSecs)
      at.n += age
      at.age = Math.max(at.age, age)
      places.set(key, at)
    }
    syncPools(g, poolsRef.current, 'spots', [...places.values()].map((at) => {
      const many = Math.min(1, Math.log1p(at.n) / Math.log1p(50))
      return { lat: at.lat, lng: at.lng, rgb: hexRgb(at.hex), power: (0.26 + 0.3 * many) * at.age, reach: 1.4 + 0.5 * many }
    }), 0.0038, 2)
    const cards = prop?.dxpeditions?.workableNow ?? []
    syncPools(
      g,
      poolsRef.current,
      'dxped',
      show.dxped && qth
        ? cards.map((c) => {
            const d = destinationPoint(qth, c.bearingDeg, c.distanceKm)
            return { lat: d.lat, lng: d.lon, rgb: [1, 0.62, 0.24] as RGB, power: 0.8, reach: 2.2 }
          })
        : [],
      0.006,
      2,
    )
  }, [ready, qth, show.decodes, show.dxped, show.spots, stations, prop, spots, needs])

  // DRAW FOR A DATA CHANGE — every input that edits the scene, so the paused loop shows it. The
  // roster and the signal lines are content-keyed above, so a 300 ms snapshot that changed nothing is no
  // change here. A new input that edits the scene belongs in one of these two lists.
  //
  // WAKE: data three-globe TWEENS in (HTML spots, paths and wedges; `show` flips layer data
  // and the graticule), the pass fly-to, and a resize.
  useEffect(() => {
    kickRef.current()
  }, [signals, points, sectorFills, show, stationCall, livePass, size.w, size.h])
  // ONE FRAME: everything this component writes straight into the scene — the pools of light, the
  // line overlays and labels, the satellite scene, the sun and the moon, and the 1 s breath.
  useEffect(() => {
    frameRef.current()
  }, [stations, needs, prop, muf, xrayLong, auroraPts, stormG, pca, sats, cqzones, workedGrids, nowMs, pulseTick, satFav, satChaseRev, qth, beamAz])

  // YOUR OWN STATION, as on the 2-D maps: the same mark, placed and drawn by the same code (features/ownStationTag),
  // on a canvas over the globe that takes no pointer. Drawn as the scene is, frame for frame, so it follows the globe
  // through a turn and costs nothing while the loop sleeps.
  const ownRef = useRef<HTMLCanvasElement>(null)
  const tagSpotRef = useRef<TagSpot | null>(null)
  const panels = useMapPanels(wrapRef, true, size)
  const textScale = useRootFontPx() / 16
  /** Every marker lying on the globe, for the tag to keep off: where, and how large it is drawn (px). */
  const markers = useMemo(() => {
    const at = (lat: number, lon: number, r: number, alt = 0) => ({ lat, lon, r, alt })
    return [
      ...(show.spots ? points.map((p) => at(p.lat, p.lng, 7, SPOT_ALT)) : []),
      ...(show.decodes ? (stations ?? []).flatMap((s) => {
        const ll = s.grid ? gridToLatLon(s.grid) : null
        return ll ? [at(ll.lat, ll.lon, 5)] : []
      }) : []),
      ...(show.dxped && qth ? (prop?.dxpeditions?.workableNow ?? []).map((c) => {
        const d = destinationPoint(qth, c.bearingDeg, c.distanceKm)
        return at(d.lat, d.lon, 6)
      }) : []),
      ...(show.muf ? (muf ?? []).filter((m) => m.mufMhz != null).map((m) => at(m.lat, m.lon, 5)) : []),
    ]
  }, [show.spots, show.decodes, show.dxped, show.muf, points, stations, qth, prop, muf])
  /** The rare grid squares to ring, one ring each however many are heard in it: those with a station heard in them, and
   *  those a spot stands on. */
  const raresBuilt = useMemo(() => {
    const out = new Map<string, { lat: number; lon: number; ink: string; fade: number; square: boolean }>()
    const put = (at: { lat: number; lon: number } | null, ink: string | null, fade: number, square: boolean) => {
      if (!at || !ink) return
      const key = `${at.lat.toFixed(1)},${at.lon.toFixed(1)}`
      const was = out.get(key)
      out.set(key, { lat: at.lat, lon: at.lon, ink, fade: Math.max(fade, was?.fade ?? 0), square: square || !!was?.square })
    }
    for (const st of show.decodes ? (stations ?? []) : []) put(st.grid ? gridToLatLon(st.grid.slice(0, 4)) : null, rarityInk(st.gridRarity), presenceFade(st.presence), true)
    for (const sp of show.spots ? spots : []) put(sp, rarityInk(sp.gridRarity), spotFade(sp.ageSecs), false)
    return [...out.values()]
  }, [show.decodes, show.spots, stations, spots])
  const rares = useStableByKey(raresBuilt, JSON.stringify(raresBuilt))
  useEffect(() => {
    const g = globeRef.current
    const canvas = ownRef.current
    const ctx = canvas?.getContext('2d')
    if (!g || !ready || !canvas || !ctx || size.w === 0 || size.h === 0) return
    const { w, h } = size
    // Device px per layout px, the UI zoom included.
    const dpr = (window.devicePixelRatio || 1) * (canvas.getBoundingClientRect().width / w || 1)
    const [devW, devH] = [Math.round(w * dpr), Math.round(h * dpr)]
    if (canvas.width !== devW || canvas.height !== devH) {
      canvas.width = devW
      canvas.height = devH
    }
    const css = getComputedStyle(document.documentElement)
    const ink = css.getPropertyValue('--text').trim() || '#e7edf6'
    const paper = css.getPropertyValue('--bg').trim() || '#0b111a'
    const s = markerScaleFor(w, h)
    const k = s * textScale
    const text = (myCall.trim() || myGrid).toUpperCase()
    ctx.font = ownTagFont(k)
    const tagSize = ownTagSize(ctx.measureText(text).width, k)
    const onGlobe = (lat: number, lon: number, alt = 0) => {
      const c = g.getCoords(lat, lon, alt)
      return new THREE.Vector3(c.x, c.y, c.z)
    }
    const me = qth && onGlobe(qth.lat, qth.lon)
    // THE STATION THE GLOBE FOLLOWS: the 2-D map's mark, a ring and its call, the ring dashed where only its country
    // is known, which the words beside it say (this globe has no corner card). Drawn here with the tag, so it keeps its size and stays legible however far the globe is.
    const dx = station?.ll && (show.paths || show.onlyStation) ? onGlobe(station.ll.lat, station.ll.lon, SPOT_ALT) : null
    const dxFont = `600 ${Math.round(12 * k)}px system-ui`
    ctx.font = dxFont
    const dxWords = station ? (station.approx ? `${station.call} (${t('map.path.approx')})` : station.call) : ''
    const dxWide = dx ? ctx.measureText(dxWords).width : 0
    const placed = markers.map((m) => ({ v: onGlobe(m.lat, m.lon, m.alt), r: m.r }))
    // Each with a point half a square north of it, for how large the square is drawn.
    const ringed = rares.map((r) => {
      const alt = r.square ? 0 : SPOT_ALT
      return { ...r, v: onGlobe(r.lat, r.lon, alt), edge: r.square ? onGlobe(r.lat + 0.5, r.lon, alt) : null }
    })
    const wedgesOn = show.openings && qth ? wedges : []
    const nameSize = new Map(wedgesOn.map((wedge) => [wedge, wedgeTagSize(ctx, wedge, k)]))
    const scene = g.scene()
    const p = new THREE.Vector3()
    const radius = onGlobe(0, 0).length()
    /** Whether the globe stands between the camera and a point. A point raised over the ground is in sight a little
     *  past the globe's edge, as a ship's mast is. */
    const behindGlobe = (cam: THREE.Camera, v: THREE.Vector3) => {
      const edge = Math.sqrt(cam.position.lengthSq() - radius * radius)
      const d = cam.position.distanceTo(v)
      return d >= edge && (cam.position.lengthSq() - cam.position.dot(v)) / d > edge
    }
    const draw = (_r: unknown, _s: unknown, cam: THREE.Camera) => {
      // THE SPOTS IN SIGHT, by the same rule as the tag's. three-globe works this out itself, but only when the camera
      // moves: at the start, against the globe's opening turn, and never again once that ends. Until the first drag it
      // showed spots from the far side and hid others in plain view. It hangs each spot's scene object on its datum.
      for (const d of points as { __threeObjHtml?: THREE.Object3D }[]) {
        if (d.__threeObjHtml) d.__threeObjHtml.visible = !behindGlobe(cam, d.__threeObjHtml.position)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      /** Where a point is drawn, or null where the globe hides it. */
      const onScreen = (v: THREE.Vector3): [number, number] | null => {
        if (behindGlobe(cam, v)) return null
        p.copy(v).project(cam)
        return [((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h]
      }
      const at = me && onScreen(me)
      const last = wedgeTagsRef.current?.tags
      wedgeTagsRef.current = null
      const dxAt = dx && onScreen(dx)
      const marks: Mark[] = []
      // The ring round a rare square, the flat maps' own: a spot's size, and round a square as large as the square is
      // drawn, up to twice that.
      for (const { v, edge, ink: rare, fade } of ringed) {
        const xy = onScreen(v)
        if (!xy) continue
        const north = edge && onScreen(edge)
        const r = Math.max(5.5 * s, Math.min(11 * s, north ? 1.15 * Math.hypot(north[0] - xy[0], north[1] - xy[1]) : 0))
        ctx.globalAlpha = fade
        drawRarityRing(ctx, xy[0], xy[1], r, rare, s)
        ctx.globalAlpha = 1
        marks.push({ x: xy[0], y: xy[1], r: r + 0.6 * s })
      }
      if (!at && !dxAt && wedgesOn.length === 0) return
      for (const m of placed) {
        const xy = onScreen(m.v)
        if (xy) marks.push({ x: xy[0], y: xy[1], r: m.r })
      }
      for (const bird of Object.values(satMarkersRef.current)) {
        p.copy(bird.position).project(cam)
        marks.push({ x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, r: 10 })
      }
      // The words on the globe (a path's heading, a bird's name) are sprites.
      const words: Box[] = []
      scene.traverseVisible((o) => {
        if (!(o as THREE.Sprite).isSprite) return
        const v = o.getWorldPosition(new THREE.Vector3())
        const xy = onScreen(v)
        if (!xy) return
        const perUnit = (cam.projectionMatrix.elements[5] * h) / 2 / -v.applyMatrix4(cam.matrixWorldInverse).z
        const [dx, dy] = [(o.scale.x * perUnit) / 2, (o.scale.y * perUnit) / 2]
        words.push({ x0: xy[0] - dx, y0: xy[1] - dy, x1: xy[0] + dx, y1: xy[1] + dy })
      })
      // Its call on the right, or on the left where the map ends first.
      const dxLeft = dxAt ? (dxAt[0] + 11 * s + dxWide > w ? dxAt[0] - 11 * s - dxWide : dxAt[0] + 11 * s) : 0
      if (dxAt) {
        marks.push({ x: dxAt[0], y: dxAt[1], r: 9 * s })
        words.push({ x0: dxLeft, y0: dxAt[1] - 7 * k, x1: dxLeft + dxWide, y1: dxAt[1] + 7 * k })
      }
      const view: WedgeView = {
        w,
        h,
        at: (ll) => onScreen(onGlobe(ll.lat, ll.lon, SECTOR_ALT)),
        under: (x, y) => {
          // Where the line of sight through (x, y) first meets the ground.
          const dir = new THREE.Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(cam).sub(cam.position).normalize()
          const hit = new THREE.Ray(cam.position, dir).intersectSphere(new THREE.Sphere(new THREE.Vector3(), radius), new THREE.Vector3())
          if (!hit) return null
          const { lat, lng } = g.toGeoCoords(hit)
          return { lat, lon: lng }
        },
      }
      const patches = qth && wedgesOn.length > 0 ? wedgePatches(qth, wedgesOn, view, panels) : undefined
      const own = at ? placeOwnTag({ at, size: tagSize, map: { w, h }, s, marks, panels, words, onWedge: patches && mostCovered(patches), last: tagSpotRef.current }) : null
      if (at) tagSpotRef.current = own?.tag?.spot ?? null
      if (qth && patches) {
        const tags = placeWedgeTags(qth, wedgesOn, view, {
          size: (wedge) => nameSize.get(wedge)!,
          s,
          panels,
          keep: own ? ownTagKeep(own, s) : [],
          marks,
          words,
          last,
          patches,
        })
        drawWedgeTags(ctx, tags, { s, k, ink, paper })
        wedgeTagsRef.current = { tags, view }
      }
      if (own) drawOwnTag(ctx, own, text, { s, k, ink, paper })
      if (dxAt && station) {
        ctx.setLineDash(station.approx ? [3 * s, 3 * s] : [])
        for (const [stroke, wide] of [[paper, 4], [ribbonInk(null), 2]] as const) {
          ctx.beginPath()
          ctx.arc(dxAt[0], dxAt[1], 8 * s, 0, Math.PI * 2)
          ctx.strokeStyle = stroke
          ctx.lineWidth = wide * s
          ctx.stroke()
        }
        ctx.setLineDash([])
        ctx.font = dxFont
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = paper
        ctx.lineWidth = 3
        ctx.strokeText(dxWords, dxLeft, dxAt[1])
        ctx.fillStyle = ribbonInk(null)
        ctx.fillText(dxWords, dxLeft, dxAt[1])
      }
    }
    scene.onBeforeRender = draw
    frameRef.current()
    return () => {
      scene.onBeforeRender = () => {}
    }
  }, [ready, size, qth, myGrid, myCall, points, markers, wedges, show.openings, station, show.paths, show.onlyStation, panels, textScale, theme, paletteKey, rares])

  // Pointer event → wrap LAYOUT coords (the .map-hover tooltip is positioned in the
  // same layout space the globe is sized in). The .app UI zoom makes visual px ≠ layout
  // px, so undo it via the rect ratio — same fix as the 2-D map's canvasXY. Reads the
  // live client size off the ref so a window resize never strands a stale scale.
  // Memoised because the spot factory below closes over it and must keep ONE identity (see there).
  const wrapXY = useCallback((e: MouseEvent): [number, number] => {
    const el = wrapRef.current
    if (!el) return [e.clientX, e.clientY]
    const rect = el.getBoundingClientRect()
    const sx = rect.width > 0 ? el.clientWidth / rect.width : 1
    const sy = rect.height > 0 ? el.clientHeight / rect.height : 1
    return [(e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy]
  }, [])

  // What a spot's own handlers must read AT EVENT TIME. The factory below is built once and
  // outlives every snapshot, so it cannot close over either of these.
  const liveRef = useRef({ onSelectCall, spots })
  useEffect(() => {
    liveRef.current = { onSelectCall, spots }
  })

  // A spot's DOM element.
  //
  // ⚠️ ONE IDENTITY FOR THE LIFE OF THE COMPONENT. three-globe's HTML layer opens its update with
  // `changedProps.hasOwnProperty('htmlElement') && dataMapper.clear()` — a new factory throws
  // every element away before the join even runs — and react-kapsule forwards this prop whenever
  // it is `!==` the previous one. Written inline in the JSX it was a new function on EVERY
  // render, and App re-renders the globe on every 300 ms snapshot: every spot on the map was
  // rebuilt ~3×/s, which is the flicker the operator reported. Globe3D.render.test.tsx §4 holds
  // both halves down by DOM-node identity.
  const spotElement = useCallback(
    (d: object) => {
      const p = d as { call: string; color: string }
      const el = document.createElement('div')
      el.className = 'globe3d-spot'
      el.style.setProperty('--c', p.color)
      el.style.setProperty('--age', String(sparksRef.current.age.get(d) ?? 1))
      sparksRef.current.el.set(d, el)
      el.onclick = () => liveRef.current.onSelectCall(p.call)
      // Rich hover tooltip matching the 2-D map (call · band · mode · freq · age …),
      // rendered as the shared .map-hover element near the cursor. Read off the CURRENT
      // snapshot, so the age it quotes is the age the 2-D map would quote.
      const showHover = (e: MouseEvent) => {
        const live = liveRef.current.spots.find((sp) => sp.call === p.call)
        if (!live) return
        const [x, y] = wrapXY(e)
        setHover({ x, y, text: spotTooltip(live) })
      }
      el.onmouseenter = showHover
      el.onmousemove = showHover
      el.onmouseleave = () => setHover(null)
      return el
    },
    [wrapXY],
  )

  // The openings' own hover, on the bare globe: a spot has its own, and wins.
  const onWedgeHover = (e: PointerEvent<HTMLDivElement>) => {
    const bare = e.target instanceof HTMLCanvasElement && e.buttons === 0
    const on = wedgeTagsRef.current
    const [x, y] = wrapXY(e.nativeEvent)
    const text = bare && on && qth ? wedgeHoverAt(qth, on.tags, on.view, x, y, units) : null
    // Off a spot, its own `onmouseleave` has already cleared the card.
    if (text != null || bare) setHover((was) => (text == null ? null : was?.text === text && Math.hypot(was.x - x, was.y - y) < 40 ? was : { x, y, text }))
  }

  // Stars exist but NONE matched (starred bird aged past the 30-day element
  // cutoff or left the group file) → the ★ filter hides every bird. Say so —
  // the 2-D map renders the same hint; a silently blank sky reads as broken.
  const satAllHidden = useMemo(() => {
    if (!show.sats || !satFav || !sats || sats.birds.length === 0) return 0
    const keys = satChaseKeys()
    if (keys.names.size === 0) return 0 // zero stars: no ★ bird to miss, the workable birds show
    return filterSatsToChased(sats.birds, keys).length === 0 ? sats.birds.length : 0
    // satChaseRev: star toggles land in storage, not props — the rev is the rerender.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show.sats, satFav, sats, satChaseRev])

  // Last of the effects, so its cleanup (which hands the context back) runs after theirs. A restored
  // context needs a frame, and this globe's loop sleeps while nothing changes.
  const paused = useGlobeWebgl(globeRef, ready, () => kickRef.current())

  const rosterCounts = useMemo(
    () => ({
      located: (stations ?? []).filter((s) => !!s.grid && gridToLatLon(s.grid) != null).length,
      rxPaths: rxPaths(stations ?? [], []).length,
    }),
    [stations],
  )
  const spotFacts = useMemo(() => propFacts(prop ?? null, txPaths(spots).length), [prop, spots])
  // Why each layer that is on draws nothing now (features/layerNotes): the 2-D map's rule, on this panel's rows and in
  // a board bar's Layers menu. By the menu's ids.
  const notes = layerNotes(LAYER_ROWS.filter((r) => (r.k === 'aurora' ? auroraOn : picks[r.k])).map((r) => globeEntry(r.k).id), {
    kind: '3d',
    station,
    only: picks.onlyStation,
    ...rosterCounts,
    ...spotFacts,
    // No flux read (none yet, too old, or no network) is not a quiet sun.
    flare: flareFoot != null || ((replayAt != null ? replayX?.flux : xrayLong) == null ? null : false),
    // The ionosonde feed always has sounders in it: an empty list is one that did not answer.
    muf: muf?.length ? muf.filter((m) => m.mufMhz != null).length : null,
    sats: sats === undefined ? null : (sats?.birds.length ?? 0),
    coverage: coverageKnown ? workedGrids.length : null,
    pass: livePass != null,
    beam: beamAz === undefined ? null : beamAz != null,
    cap: pca === null ? 'none' : capPic,
    aurora: auroraOval == null ? null : auroraPic,
  })
  const notesKey = JSON.stringify(notes)
  useEffect(() => onLayerNotes?.(JSON.parse(notesKey) as LayerNotes), [notesKey, onLayerNotes])

  return (
    <div ref={wrapRef} className="globe3d-wrap" onPointerMove={onWedgeHover} onPointerLeave={() => setHover(null)}>
      <button
        type="button"
        className={`globe3d-spin${spin ? ' active' : ''}`}
        onClick={() => setSpin((s) => !s)}
        title={spin ? t('globe.spin.stop.title') : t('globe.spin.start.title')}
      >
        {spin ? t('globe.spin.pause') : t('globe.spin.play')}
      </button>
      {/* Layers panel — the same place and the same fold as the 2-D map's (MapLayersPanel). Grows
          as Phase B adds layers. (Was gated on the Expert detail level, removed 2026-07-26.) */}
      {(
        // Folded by default on a small window, and where it would cover the Conditions rail (the 2-D map's rule).
        <MapLayersPanel
          className="globe3d-layers"
          title={t('globe.layers.head')}
          narrow={!panelsOpen || (prop != null && size.w > 0 && size.w < OVERLAYS_SIDE_BY_SIDE_PX)}
        >
          {LAYER_ROWS.map((row) => (
            <Fragment key={row.k}>
              <label title={globeEntry(row.k).tip()}>
                <input
                  type="checkbox"
                  checked={row.k === 'aurora' ? auroraOn : picks[row.k]}
                  onChange={(e) => {
                    // Unticking the aurora during a storm is the operator's off, in one click (the
                    // 2-D map's rule); their own choice is written unless the storm alone had it on.
                    if (row.k === 'aurora' && storm && !e.target.checked) setAuroraDismissal(true)
                    if (!(row.k === 'aurora' && auroraAuto)) setShow((s) => ({ ...s, [row.k]: e.target.checked }))
                  }}
                />
                {'labelKey' in row ? t(row.labelKey) : row.label}
              </label>
              {notes[globeEntry(row.k).id] && (
                <span className="map-layer-note" data-stale="">
                  {notes[globeEntry(row.k).id]}
                </span>
              )}
              {row.k === 'flare' && (
                <ReplayButton
                  on={replayAt != null}
                  win={replayWin}
                  startMs={replayStart(flareNoaa?.series, nowMs)}
                  onStart={setReplayMs}
                  onStop={() => setReplayMs(null)}
                />
              )}
              {row.k === 'sats' && show.sats && (
                // The ★/All chip on the 3-D surface too — same reachability
                // argument as the 2-D Layers panel (the Passes pane that also
                // carries it may not be placed in the layout at all).
                <button
                  type="button"
                  className={`sat-fav-toggle${satFav ? ' on' : ''}`}
                  aria-label={t('globe.sats.filter.aria')}
                  aria-pressed={satFav}
                  title={
                    !satFav
                      ? t('globe.sats.filter.off.title')
                      : satChaseKeys().names.size === 0
                        ? t('globe.sats.filter.none.title')
                        : t('globe.sats.filter.on.title')
                  }
                  onClick={() => setSatFavOnly(!satFav)}
                >
                  {satFav ? '★' : t('globe.sats.filter.all')}
                </button>
              )}
            </Fragment>
          ))}
        </MapLayersPanel>
      )}
      {/* The space-weather chip stack beside the Layers panel — the 2-D map's, the same chips: the
          flare chip, then NOAA's storm-watch countdown (a chip, not a 3-D object: nothing on the way
          is drawn as if it were measured). Always rendered: the storm-watch chip decides for itself
          whether it shows, and an empty stack lets the pointer through and takes no room. On a
          narrow globe it shows two chips and one "+N more" for the rest (WxChipStack). */}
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
                footDrawn={show.flare && flareFoot != null}
                onScrub={setReplayMs}
                onBack={() => setReplayMs(null)}
              />
            ),
          },
          replayAt == null &&
            show.flare &&
            flareFoot &&
            xrayLong != null && {
              key: 'flare',
              now: { card: 'flare', flux: xrayLong },
              node: (
                <FlareChip
                  xrayLong={xrayLong}
                  foot={flareFoot}
                  noaa={flareNoaa}
                  qth={qth}
                  nowMs={nowMs}
                  snapAt={prop?.spaceWx?.xrayAt ?? null}
                  regions={solarRegions}
                />
              ),
            },
          show.pca &&
            pca &&
            capPic &&
            capShown(pca, capPic) && { key: 'pca', now: { card: 'pca', level: sScale(pca) }, node: <PcaChip pca={pca} pic={capPic} nowMs={nowMs} /> },
          auroraPic &&
            auroraOval != null &&
            (storm || auroraPic.mode !== 'ovation') && {
              key: 'aurora',
              now: { card: 'aurora', ...stormLevels(kn, arrival) },
              node: <AuroraChip pic={auroraPic} level={stormG} stormWhy={storm ? auroraStormWhy(kn, arrival) : null} />,
            },
        ]}
      />
      {show.onlyStation && notes.onlyStation && (
        <div className="map-empty-hint">{station ? `${station.call}: ${t('map.path.noPosition')}` : t('map.onlyStation.nobody')}</div>
      )}
      {satAllHidden > 0 && (
        // The 2-D map renders this same hint word for word — one key, deliberately.
        <div className="map-empty-hint sats">{t('map.sats.allHidden', { count: satAllHidden })}</div>
      )}
      {/* The same on-map insight rail (openings / band advisor / MUF) the 2-D map shows —
          overlaid on the right, so the 3-D globe has the same operating windows. */}
      {prop && (
        <MapInsightRail
          prop={prop}
          outlook={outlook}
          onBandClick={onBandClick}
          activeBand={activeBand}
          foldedByDefault={!panelsOpen}
        />
      )}
      {/* The pass in WORDS. The scene above is WebGL, which a screen reader
          cannot see (this app has a standing a11y commitment), and it also
          answers "what am I looking at" for everyone else. The bird's own az/el
          — never the commanded antenna pair — and no range at all rather than a
          zero when there is none. Re-rendered by the 2 s status poll itself, so
          the countdown needs no clock of its own.

          Deliberately NOT a live region: every number here changes on the 2 s
          poll, so announcing them would talk over the operator continuously.
          The text is in the DOM to be read on demand — which is what makes the
          WebGL scene accessible — not to interrupt. (The sky dome's own text
          equivalent follows the same rule.) */}
      {livePass && (
        <div className="globe3d-pass" role="group" aria-label={t('globe.pass.aria', { name: livePass.name })}>
          <b>{livePass.name}</b>
          <span>
            {t('globe.pass.elAz', {
              el: Math.round(livePass.satElDeg),
              az: Math.round(livePass.satAzDeg),
            })}
          </span>
          <span>{fmtDistanceKm(livePass.rangeKm, units)}</span>
          <span>{t('globe.pass.losIn', { mmss: mmss(livePass.losUnix - Date.now() / 1000) })}</span>
        </div>
      )}
      {size.w > 0 && size.h > 0 && (
        <Globe
          ref={globeRef}
          width={size.w}
          height={size.h}
          onGlobeReady={() => setReady(true)}
          backgroundColor="rgba(0,0,0,0)"
          globeMaterial={globeMat}
          showAtmosphere
          atmosphereColor="#68a8e2"
          atmosphereAltitude={0.18}
          showGraticules={show.grid}
          htmlElementsData={show.spots ? points : []}
          htmlLat="lat"
          htmlLng="lng"
          htmlAltitude={SPOT_ALT}
          htmlElement={spotElement}
          ringsData={rings}
          ringColor={() => '#4ea1ff'}
          ringMaxRadius={1.6}
          ringPropagationSpeed={0.7}
          ringRepeatPeriod={2600}
        />
      )}
      <canvas ref={ownRef} className="globe3d-own" aria-hidden="true" />
      {/* The same keys the 2-D map shows under it, over the globe's foot. After the globe in the page: before it,
          the globe's own canvas was painted over them. */}
      <div className="map-keys globe3d-keys">
        {show.muf && <MufLegend />}
        <MapLegend glow />
      </div>
      {paused && <GlobePaused onReload={onReload} />}
      {hover && (
        <div
          ref={hoverRef}
          className="map-hover"
          style={placeHoverCard({ ax: hover.x, ay: hover.y, cw: 0, ch: 0, vw: size.w, vh: size.h, clear: 12 })}
        >
          {hover.text}
        </div>
      )}
    </div>
  )
}
