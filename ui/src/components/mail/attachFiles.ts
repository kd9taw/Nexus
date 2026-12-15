// FILES FOR A MESSAGE: a picked file as the name and base64 bytes `winlink_compose` takes, and the
// offer to shrink a picture.
//
// The shrink is done here in the webview, on a canvas: the picture is drawn at a longest side of 1024,
// 640 or 320 px and encoded as JPEG, and each result's real byte count is what the offer states. Only
// sizes smaller than the picture are offered. Nothing here changes a draft: MailView swaps the bytes in
// only when the operator clicks an offer. A picture the webview cannot decode gets no offer.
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

/** A picked file's bytes as base64. */
export async function readFile(file: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await file.arrayBuffer()))
}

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
      out.push({ side, data: await readFile(blob), size: blob.size })
    }
    return out
  } finally {
    image.close()
  }
}
