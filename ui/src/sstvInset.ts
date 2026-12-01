// The reply inset for the SSTV composer (picture-in-picture) — the pure half.
//
// An SSTV reply often carries the other station's own picture, small, in a corner of yours:
// they see their picture came through, and how well. This is that inset: a received picture
// scaled into one corner of the transmit raster, with a plain white border so its edge reads
// against any background after the demod's chroma smear.
//
// ORDER IN THE COMPOSER: background picture → INSET → text overlays → ID plate. The inset sits
// under the operator's text and under the ident, so it can never cover the identification. An
// ident the operator says is in their own artwork is not one it can see, so while an inset is
// present the composer draws the plate anyway (SstvView's idCarriedWithoutPlate).
// Placement is in DESTINATION-raster pixels (like the plate), so the crop drag moves the
// background behind it and never the inset.
//
// SIZE: a third of the raster, aspect kept. Received pictures are already SSTV rasters, so a
// third is big enough to recognise and small enough to leave the reply's own picture the room.

export type InsetCorner = 'tl' | 'tr' | 'bl' | 'br'
export const INSET_CORNERS: readonly InsetCorner[] = ['tl', 'tr', 'bl', 'br']
/** The ID plate is drawn top-left, so the inset starts in the opposite corner. */
export const DEFAULT_INSET_CORNER: InsetCorner = 'br'
/** The inset's largest side as a fraction of the raster's same side. */
export const INSET_FRACTION = 1 / 3

export interface InsetRect {
  /** The picture's rectangle; the border is drawn OUTSIDE it, `border` px wide. */
  x: number
  y: number
  w: number
  h: number
  border: number
}

/** Where a `srcW`×`srcH` received picture goes in a `width`×`height` raster, in `corner`. */
export function insetRect(width: number, height: number, srcW: number, srcH: number, corner: InsetCorner): InsetRect {
  const border = Math.max(2, Math.round(width / 160))
  // Margin from the raster edge to the border's outer edge.
  const margin = Math.max(2, Math.round(width / 64))
  const scale = Math.min((width * INSET_FRACTION) / srcW, (height * INSET_FRACTION) / srcH)
  const w = Math.max(1, Math.round(srcW * scale))
  const h = Math.max(1, Math.round(srcH * scale))
  const left = margin + border
  const top = margin + border
  const right = width - margin - border - w
  const bottom = height - margin - border - h
  return {
    x: corner === 'tl' || corner === 'bl' ? left : right,
    y: corner === 'tl' || corner === 'tr' ? top : bottom,
    w,
    h,
    border,
  }
}

/** Draw the inset onto the transmit canvas, in destination-raster pixels. */
export function drawInset(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  src: { img: CanvasImageSource; w: number; h: number },
  corner: InsetCorner,
): void {
  if (src.w <= 0 || src.h <= 0) return
  const r = insetRect(width, height, src.w, src.h, corner)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(r.x - r.border, r.y - r.border, r.w + 2 * r.border, r.h + 2 * r.border)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(src.img, 0, 0, src.w, src.h, r.x, r.y, r.w, r.h)
  ctx.restore()
}
