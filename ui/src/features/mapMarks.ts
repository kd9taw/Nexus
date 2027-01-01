// WHAT THE FLAT MAPS AND THE 3-D GLOBE SHOW ALIKE about a station's mark. Both call these, so the two cannot drift.
import type { GridRarity, NeedTag, Presence } from '../types'

/** How much of its light a decoded station keeps by when it was last heard. */
export const presenceFade = (p: Presence) => (p === 'idle' ? 0.75 : p === 'stale' ? 0.5 : 1)
/** The same for a live spot, by its age. */
export const spotFade = (ageSecs: number) => (ageSecs < 600 ? 1 : ageSecs < 1800 ? 0.75 : 0.5)

/** The ring round a rare grid square: its ink (the .rarity-gem palette's), or null for a square too common to mark. */
export function rarityInk(r: GridRarity | null | undefined): string | null {
  if (r === 'ultraRare') return '#c084fc' // violet — water-only grid
  if (r === 'rare') return '#f5a524' // amber — islet/sliver grid
  return null
}
/** Draw it, at the map's marker scale `s`. */
export function drawRarityRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, ink: string, s: number): void {
  ctx.beginPath()
  ctx.setLineDash([2 * s, 2 * s])
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.strokeStyle = ink
  ctx.lineWidth = 1.2 * s
  ctx.stroke()
  ctx.setLineDash([])
}

/** Need tier → a dot color (matches the decode/roster palette). `null` = no
 * specific need (fall back to worked/SNR coloring). */
export function needColor(tag: NeedTag | undefined): string | null {
  // Matches the shared --need-* palette (styles.css) so the map, roster, and
  // decode feed speak ONE color language for what's needed.
  switch (tag) {
    case 'NewEntity':
      return '#f23ec0' // magenta — all-time-new one (ATNO)
    case 'NewIota':
      return '#fb7185' // coral — new IOTA island group
    case 'NewZone':
      return '#c084fc' // violet — new zone
    case 'NewBand':
      return '#f59e0b' // orange — new band-slot
    case 'NewMode':
      return '#22d3ee' // cyan — new mode
    case 'Confirm':
      return '#9ca3af' // grey — worked, needs a confirmation
    default:
      return null
  }
}
/** "Heard" on a light map (neither needed nor worked): pale, so it reads on the night side; by day the dark edge every mark
 *  has draws it. A dark map has the theme's own pale ink (--text-dim). */
export const HEARD_ON_LIGHT = '#f4f8fc'
/** The needs, the strongest first: which one a place with several shows. */
export const NEED_ORDER: readonly NeedTag[] = ['NewEntity', 'NewIota', 'NewZone', 'NewBand', 'NewMode', 'Confirm']
/** Which of several stations on one point is on top, the lowest: the strongest need, then one heard, then one worked. A need
 *  without a color (watched, new state, grid or park) is drawn as heard or worked, and ranks as that. */
export const markRank = (need: NeedTag | undefined, worked: boolean) => (need && needColor(need) ? NEED_ORDER.indexOf(need) : NEED_ORDER.length + (worked ? 1 : 0))

/** HOW LARGE A MARK IS ON A FLAT MAP. Every station of a grid square stands on its middle, so on a crowded map a mark wider
 *  than its square lies over its neighbors', and a few hundred of them bury the country under them. A quiet map (up to
 *  80 marks on screen) keeps every mark at its full size; from there to 400 they shrink until the largest fits the
 *  square with its outline; zooming in gives the square room and the marks their size back. `degPx` is a degree on
 *  screen, which is a square's height; `s` is the map's marker scale, already in every size given to `r`. */
export interface MarkFit {
  /** 0 on a quiet map, 1 on a crowded one. */
  crowd: number
  /** What a mark's outline and the gap of its ring are multiplied by. */
  k: number
  /** The radius of a mark whose full one is `full`; a needed station's keeps to its square too, but never under 2.8 px. */
  r: (full: number, needed?: boolean) => number
}
export function markFit(onScreen: number, degPx: number, s: number): MarkFit {
  const crowd = Math.max(0, Math.min(1, (onScreen - 80) / 320))
  // 11: the largest plain mark (5 px) across, with its 1 px outline. Never under 0.4 of a small map's size, to be seen at all.
  const share = Math.max(0.4 / s, Math.min(1, degPx / (11 * s)))
  const k = 1 - crowd * (1 - share)
  return {
    crowd,
    k,
    r: (full, needed = false) => (needed ? full - crowd * (full - Math.max(2.8, Math.min(full * share, degPx / 2))) : Math.max(1.2, full * k)),
  }
}
