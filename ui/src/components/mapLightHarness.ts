// What the flat maps' light tests record: a canvas's calls, and the pictures put on a canvas of its own (jsdom draws nothing).
export type LightOp = { k: string; ink: string; alpha: number; src?: HTMLCanvasElement; r?: number; text?: string; a: unknown[] }

export function recording() {
  const ops = new Map<HTMLCanvasElement, LightOp[]>()
  const cleared = new Map<HTMLCanvasElement, number>()
  const pictures = new Map<HTMLCanvasElement, { width: number; height: number; data: Uint8ClampedArray }>()
  const contexts = new Map<HTMLCanvasElement, unknown>()
  const rec = {
    puts: 0,
    opsOf: (c: HTMLCanvasElement) => ops.get(c) ?? [],
    clears: (c: HTMLCanvasElement) => cleared.get(c) ?? 0,
    /** The picture a canvas holds, if one was put on it. */
    picture: (c: HTMLCanvasElement) => pictures.get(c),
    /** The color where the picture is strongest. */
    brightest: (c: HTMLCanvasElement) => {
      const { data } = pictures.get(c)!
      let at = 0
      for (let k = 0; k < data.length; k += 4) if (data[k + 3] > data[at + 3]) at = k
      return [...data.slice(at, at + 3)]
    },
    getContext(this: HTMLCanvasElement) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const canvas = this
      if (!contexts.has(canvas)) {
        const s: Record<string | symbol, unknown> = { globalAlpha: 1 }
        const saved: unknown[] = []
        contexts.set(canvas, new Proxy(s, {
          get: (_, k) => {
            if (k in s) return s[k]
            if (k === 'canvas') return canvas
            return (...a: unknown[]) => {
              if (k === 'clearRect') {
                ops.set(canvas, [])
                cleared.set(canvas, (cleared.get(canvas) ?? 0) + 1)
              }
              if (k === 'save') saved.push(s.globalAlpha)
              if (k === 'restore') s.globalAlpha = saved.pop()
              if (k === 'createImageData') return { width: a[0], height: a[1], data: new Uint8ClampedArray((a[0] as number) * (a[1] as number) * 4) }
              if (k === 'putImageData') {
                rec.puts++
                pictures.set(canvas, a[0] as never)
              }
              if (!ops.has(canvas)) ops.set(canvas, [])
              ops.get(canvas)!.push({ k: String(k), ink: String(k === 'stroke' ? s.strokeStyle : s.fillStyle), alpha: Number(s.globalAlpha), a,
                src: k === 'drawImage' ? (a[0] as HTMLCanvasElement) : undefined, r: k === 'arc' ? (a[2] as number) : undefined, text: k === 'fillText' ? String(a[0]) : undefined })
              return k === 'measureText' ? { width: 30 } : { addColorStop() {} }
            }
          },
          set: (_, k, v) => ((s[k] = v), true),
        }))
      }
      return contexts.get(canvas)
    },
  }
  return rec
}
type Rec = ReturnType<typeof recording>

/** The draws of a picture on `map` since it was last cleared. */
export const lightOf = (rec: Rec, map: HTMLCanvasElement) => rec.opsOf(map).filter((o) => o.src && rec.picture(o.src))
export const maxOpacity = (rec: Rec, o: LightOp) => rec.picture(o.src!)!.data.reduce((m, v, i) => (i % 4 === 3 ? Math.max(m, v) : m), 0) / 255
export const lit = (rec: Rec, o: LightOp) => rec.picture(o.src!)!.data.filter((v, i) => i % 4 === 3 && v > 0).length

/** A 2° by `dLon`° grid between two northern latitudes. */
export function grid(from: number, to: number, dLon: number, prob: number) {
  const out: { lat: number; lon: number; prob: number }[] = []
  for (let lat = from; lat <= to; lat += 2) for (let lon = -180; lon < 180; lon += dLon) out.push({ lat, lon, prob })
  return out
}
