// A JPEG with the EXIF block a phone writes, for the tests and the Mail probe: the same picture with a
// position in it, with a location block that holds no position, or with no location block at all.

/** One EXIF (APP1) segment. `position` holds a latitude; `empty` is the location block some cameras
 *  write with positioning off, which holds its version number and nothing else. */
function exifSegment(gps: 'position' | 'empty' | 'none', little: boolean): Uint8Array {
  const tiff = new Uint8Array(120)
  const v = new DataView(tiff.buffer)
  const u16 = (at: number, n: number) => v.setUint16(at, n, little)
  const u32 = (at: number, n: number) => v.setUint32(at, n, little)
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    u16(at, tag)
    u16(at + 2, type)
    u32(at + 4, count)
    u32(at + 8, value)
  }
  tiff.set(little ? [0x49, 0x49] : [0x4d, 0x4d])
  u16(2, 42)
  u32(4, 8)
  // The first directory: the picture's width, and the location block's place.
  u16(8, gps === 'none' ? 1 : 2)
  entry(10, 0x0100, 4, 1, 640)
  if (gps !== 'none') entry(22, 0x8825, 4, 1, 40)
  // The location block: its version, and a latitude as three fractions.
  if (gps !== 'none') u16(40, gps === 'position' ? 2 : 1)
  if (gps !== 'none') entry(42, 0x0000, 1, 4, 0x02030000)
  if (gps === 'position') {
    entry(54, 0x0002, 5, 3, 80)
    for (let i = 0; i < 3; i++) {
      u32(80 + i * 8, 41 + i)
      u32(84 + i * 8, 1)
    }
  }
  return app1([0x45, 0x78, 0x69, 0x66, 0, 0], tiff)
}

function app1(name: number[], data: Uint8Array): Uint8Array {
  const len = 2 + name.length + data.length
  return new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff, ...name, ...data])
}

/** `jpeg` with `segment` put in front of everything after its first marker. */
function withSegment(jpeg: Uint8Array, segment: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array([...jpeg.subarray(0, 2), ...segment, ...jpeg.subarray(2)])
}

/** The smallest thing with a JPEG's markers: start, one quantisation segment, end. */
export const BARE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, 0xff, 0xd9])

export const withExif = (jpeg: Uint8Array, gps: 'position' | 'empty' | 'none', little = true) =>
  withSegment(jpeg, exifSegment(gps, little))

/** `jpeg` with a position in its XMP text instead, as photo editors write it. */
export const withXmpPosition = (jpeg: Uint8Array) => {
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0))
  const xmp = new Uint8Array(text('<rdf:Description exif:GPSLatitude="41,42.5N"/>'))
  return withSegment(jpeg, app1([...text('http://ns.adobe.com/xap/1.0/'), 0], xmp))
}
