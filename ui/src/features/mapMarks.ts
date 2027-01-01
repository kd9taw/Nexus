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
/** The needs, the strongest first: which one a place with several shows. */
export const NEED_ORDER: readonly NeedTag[] = ['NewEntity', 'NewIota', 'NewZone', 'NewBand', 'NewMode', 'Confirm']
