// THE MAP STYLE (Map layers ▸ Map style; #444): how the flat map and the 2-D globe paint land and
// sea, chosen apart from the UI theme. The standard basemap is a light atlas (STANDARD_MAP) in both UI
// themes; until this, the only dark map came with a dark built-in theme, which also changes the whole
// UI. The 3-D globe keeps its photographs of the Earth and never reads this.
//
// ## Three styles and Auto, and the precedence
//
// Atlas (STANDARD_MAP), Dusk (DUSK_MAP, below; it replaced Dark) and Night (NIGHT_MAP: the Console
// theme's map). The stored PICK is a style the operator pinned, or nothing, which is AUTO:
//   - a pinned style paints its own palette, on every theme (`mapPaletteFor`), and stays when the
//     theme changes;
//   - Auto paints by the UI theme: Atlas on a light theme, Dusk on the dark theme (Console, the
//     near-black palette, included), and a dark built-in theme's own map where the theme brings one
//     (its `map` block in features/skins.ts, read from the sheet's tokens).
// Auto is what every window starts on, and no board chooses a style: the look of the map follows
// the theme until the operator pins one. A record an older build stored as "dark" reads as Dusk.
//
// THE DAYLIGHT SIDE IS ALWAYS THE LIGHTER ONE, in every style: the night shading (MapView
// `nightShadeFor`) darkens each palette's land and sea by a visible step, and each palette's land
// stands off its sea on both sides. features/mapStyle.test.ts computes both for every style.
//
// ## A dark map's markers are the dark palette's
//
// Every marker, arc and label on the 2-D map is painted from the theme's inks, and the light theme's
// are dark (made to read on white): on a dark map they would vanish. So on Dusk and Night MapView reads its
// inks from a display well (styles.css DISPLAY WELLS), which IS the dark palette at the mode's own
// contrast, Night and colour-role picks included. In the dark themes that changes nothing.
// features/mapStyle.test.ts holds every overlay over DUSK_MAP to its floor, in every mode.
//
// ## Stored per window
//
// One record per window (`nexus.map.style`, features/windowScope), shared by every 2-D map in that
// window (Connect's map and the APRS map) so the look does not change with the intent or the view.
// A pop-out starts on the main window's pick. Anything stored that is not a style reads as no pick.
import { useCallback, useSyncExternalStore } from 'react'
import { STANDARD_MAP, skinOf, type MapToken, type SkinId } from './skins'
import { surfaceGet, surfaceSet } from './windowScope'

export const MAP_STYLES = ['atlas', 'dusk', 'night'] as const
export type MapStyle = (typeof MAP_STYLES)[number]
/** What the control lists: Auto (no pick: the map follows the theme), or a style to pin. */
export type MapStyleOption = 'auto' | MapStyle

/** The Dusk basemap: a slate-blue sea and sage land with pale steel lines, between Atlas and Night. Its
 *  grounds are as light as the marker floor allows (every band and need colour holds 3:1 on land, sea and
 *  the globe's lit sea), about twice Night's land, so the night side is plainly the darker one. Plain hexes: the canvas reads them as strings. */
export const DUSK_MAP: Readonly<Record<MapToken, string>> = {
  '--map-ocean': '#0a172a', // the sea and the lakes: slate blue
  '--map-land': '#223329', // sage land on the flat World and Beam maps
  '--map-land-globe': '#1f2f26', // a step darker on the 2-D globe, so its shading reads as a sphere
  '--map-coast': '#b4c6d4', // coastlines and borders, the grid and the range rings
  '--map-state': '#8296a6', // US state lines, quieter than the coast
  '--map-rim': '#4a6a8a', // the globe's edge, and the rivers
  '--map-ocean-lit': '#182a40', // the globe's lit sea, toward the light
  '--map-ocean-deep': '#050b14', // the globe's limb
}

/** The Night basemap (the operator's pick of 2026-11-21, "the muted Night map"): a near-black sea and grey-navy
 *  land with quiet steel lines — the Console palette's own map, so it is one palette, held by the same dark-map
 *  floors (features/mapStyle.test.ts reads every theme's map), and selectable under any theme. */
export const NIGHT_MAP: Readonly<Record<MapToken, string>> = skinOf('console')!.map!

/** A stored value as a style, or null for anything else (a store from another build included). */
export function mapStyleOf(v: unknown): MapStyle | null {
  // Dusk replaced Dark: a pick an older build stored as "dark" is the operator's dark-map pick still.
  if (v === 'dark') return 'dusk'
  return v === 'atlas' || v === 'dusk' || v === 'night' ? v : null
}

const STYLE_KEY = 'nexus.map.style'
const STYLE_EVENT = 'nexus-map-style'

/** The pick this session made when storage would not keep it (full, or unavailable): the pick still
 *  applies until the window closes, as surfaceSet promises. Undefined while storage keeps the record. */
let unstored: MapStyle | null | undefined

/** This window's pick, clamped on load. */
export function loadMapStyle(): MapStyle | null {
  return unstored !== undefined ? unstored : mapStyleOf(surfaceGet(STYLE_KEY))
}

/** Store this window's pick (null: no pick, the theme's map) and tell this window's other maps. No pick
 *  is stored as an empty record, so a pop-out that cleared its pick stops following the main window's. */
export function saveMapStyle(style: MapStyle | null): void {
  surfaceSet(STYLE_KEY, style ?? '')
  unstored = surfaceGet(STYLE_KEY) === (style ?? '') ? undefined : style
  window.dispatchEvent(new Event(STYLE_EVENT))
}

/** A pick made on another map in this window (STYLE_EVENT), or in another window (`storage`): a
 *  pop-out still reading the main window's record follows a change made there at once. */
const subscribe = (onChange: () => void) => {
  window.addEventListener(STYLE_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(STYLE_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

/** [this window's pick, its setter]: every 2-D map in the window follows a change made on any of them. */
export function useMapStyle(): [MapStyle | null, (style: MapStyle | null) => void] {
  const style = useSyncExternalStore(subscribe, loadMapStyle, loadMapStyle)
  const set = useCallback((s: MapStyle | null) => saveMapStyle(s), [])
  return [style, set]
}

/** The palette a pick paints, or null: no pick, the theme's tokens paint (see the precedence above). */
export function mapPaletteFor(pick: MapStyle | null): Readonly<Record<MapToken, string>> | null {
  return pick === 'dusk' ? DUSK_MAP : pick === 'night' ? NIGHT_MAP : pick === 'atlas' ? STANDARD_MAP : null
}

/** Whether the theme painting now brings a map of its own (a dark built-in theme). The Console theme's map IS
 *  Night, which is a style of its own here: under Console, Auto is Dusk like any dark theme. */
const themeMap = (skin: SkinId | null) => skinOf(skin)?.map
const themeIsNight = (skin: SkinId | null) => themeMap(skin) === NIGHT_MAP
const themeHasMap = (skin: SkinId | null) => themeMap(skin) !== undefined && !themeIsNight(skin)

/** What AUTO paints (the operator's pick of 2026-11-25: Auto by default, Atlas on light and Dusk on dark):
 *  a dark built-in theme's own map where it brings one (null: the theme's tokens); Dusk on the dark UI theme
 *  and under Console; Atlas (null: the standard tokens) on the light themes. */
export function defaultMapStyle(skin: SkinId | null, theme: 'light' | 'dark' = 'light'): MapStyle | null {
  if (themeHasMap(skin)) return null
  if (themeIsNight(skin)) return 'dusk'
  return skinOf(skin) === undefined && theme === 'dark' ? 'dusk' : null
}

/** The style a 2-D map paints: the window's pinned style, else what Auto paints under its theme. */
export function effectiveMapStyle(pick: MapStyle | null, skin: SkinId | null, theme: 'light' | 'dark' = 'light'): MapStyle | null {
  return pick ?? defaultMapStyle(skin, theme)
}

/** The control's choices: Auto first, then the three styles to pin. The same under every theme. */
export function mapStyleOptions(): MapStyleOption[] {
  return ['auto', ...MAP_STYLES]
}

/** The choice the control shows: the pinned style, or Auto. */
export function mapStyleShown(pick: MapStyle | null): MapStyleOption {
  return pick ?? 'auto'
}

/** What choosing `option` stores: nothing for Auto, the style itself for a pin (kept when the theme changes). */
export function mapStylePick(option: MapStyleOption): MapStyle | null {
  return option === 'auto' ? null : option
}
