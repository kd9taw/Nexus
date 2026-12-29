// FILES FOR A MESSAGE: a picked file as the name and base64 bytes `winlink_compose` takes, and the
// offer to shrink a picture.
//
// The shrink is done here in the webview, on a canvas: the picture is drawn at a longest side of 1024,
// 640 or 320 px and encoded as JPEG, and each result's real byte count is what the offer states. Only
// sizes smaller than the picture are offered. Nothing here changes a draft: MailView swaps the bytes in
// only when the operator clicks an offer. A picture the webview cannot decode gets no offer.
//
// A JPEG can carry where it was taken, in its EXIF block or its XMP text. `hasLocation` finds that, so the
// screen can say so; nothing is taken out of a file. A shrunk picture is drawn afresh and carries neither.
//
// No new dependency: `createImageBitmap`, a canvas and `toBlob` are the webview's own.

/** The longest sides a picture may be shrunk to, largest first. */
export const SHRINK_SIDES = [1024, 640, 320] as const

/** One way to make a picture smaller: its longest side, its JPEG bytes as base64, and their count. */
export interface ShrinkOffer {
  side: number
  data: string
  size: number
}

/** Bytes as standard base64, in chunks so a large file does not overflow the argument list. */
export function bytesToBase64(bytes: Uint8Array): string {
  let text = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(text)
}

/** How many bytes a standard base64 string decodes to. */
export function base64Len(data: string): number {
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.floor((data.length * 3) / 4) - pad
}

/** The bytes a standard base64 string stands for. */
export const base64ToBytes = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))

/** A picked file's bytes as base64, and whether they say where a photo was taken. */
export async function readFile(file: Blob): Promise<{ data: string; location: boolean }> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return { data: bytesToBase64(bytes), location: hasLocation(bytes) }
}

/** Whether these bytes are a JPEG that carries a position. */
export function hasLocation(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The segments before the picture itself: a marker, a length that counts its own two bytes, the data.
  let at = 2
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]
    if (marker === 0xff) {
      at += 1 // a fill byte
      continue
    }
    if (marker === 0xda || marker === 0xd9) return false
    const end = at + 2 + view.getUint16(at + 2)
    if (marker === 0xe1 && segmentHasLocation(bytes.subarray(at + 4, end))) return true
    at = end
  }
  return false
}

const EXIF_TAG_GPS = 0x8825

/** One APP1 segment: EXIF with a location block that holds more than its version number (some cameras
 *  write an empty one with positioning off), or XMP text that names a latitude. */
function segmentHasLocation(segment: Uint8Array): boolean {
  const text = new TextDecoder('latin1')
  if (text.decode(segment.subarray(0, 6)) !== 'Exif\0\0') return text.decode(segment).includes('GPSLatitude')
  const tiff = segment.subarray(6)
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const little = tiff[0] === 0x49
  /** The directory at `start`: each entry's tag and value. */
  const entries = (start: number): [tag: number, value: number][] =>
    Array.from({ length: view.getUint16(start, little) }, (_, i) => {
      const entry = start + 2 + i * 12
      return [view.getUint16(entry, little), view.getUint32(entry + 8, little)]
    })
  try {
    const gps = entries(view.getUint32(4, little)).find(([tag]) => tag === EXIF_TAG_GPS)
    return gps !== undefined && entries(gps[1]).some(([tag]) => tag !== 0)
  } catch {
    // A directory that points outside its segment holds nothing that can be read.
    return false
  }
}

/** A picture by its name alone, for a file that came back from disk without its type. */
export const PICTURE_NAME = /\.(jpe?g|png|gif|webp|bmp)$/i

/** A file the webview may be able to draw. */
export const isPicture = (file: Blob) => file.type.startsWith('image/')

/** Every smaller size this picture can be shrunk to, each with its real JPEG size. Empty when the
 *  picture is already small enough or cannot be decoded. */
export async function shrinkOffers(file: Blob): Promise<ShrinkOffer[]> {
  let image: ImageBitmap
  try {
    image = await createImageBitmap(file)
  } catch {
    return []
  }
  try {
    const longest = Math.max(image.width, image.height)
    const out: ShrinkOffer[] = []
    for (const side of SHRINK_SIDES) {
      if (longest <= side) continue
      const scale = side / longest
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return []
      // JPEG has no transparency: a transparent picture goes on white rather than black.
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
      if (!blob) continue
      out.push({ side, data: (await readFile(blob)).data, size: blob.size })
    }
    return out
  } finally {
    image.close()
  }
}
