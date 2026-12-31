// WHAT THE FLAT MAPS AND THE 3-D GLOBE SHOW ALIKE about a station's mark. Both call these, so the two cannot drift.
import type { GridRarity, Presence } from '../types'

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
