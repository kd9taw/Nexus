// THE ROTATOR'S COMPASS DIAL, compact — the operator's dial (a compass rose, the beam's wedge, the needle) at a
// size that stands inline in a strip. North up, clockwise, the needle on the rotator's true azimuth and the wedge
// the beam's width either side of it. Drawn in the text's own colour: it is a readout, and it keys, stops and
// selects nothing. Where it is drawn the azimuth's number stands beside it in words, so the dial is never the only
// reading.
const TICKS = Array.from({ length: 12 }, (_, i) => i * 30)

/** A point on the dial's circle at a bearing (degrees, north up, clockwise). */
function at(c: number, r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180
  return [c + r * Math.cos(a), c + r * Math.sin(a)]
}

export function RotorDial({ az, size = 22, beamDeg = 60 }: { az: number; size?: number; beamDeg?: number }) {
  const c = size / 2
  const r = c - 1
  const [x1, y1] = at(c, r - 1, az - beamDeg / 2)
  const [x2, y2] = at(c, r - 1, az + beamDeg / 2)
  const [nx, ny] = at(c, r - 1.5, az)
  return (
    <svg className="rotor-dial" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden style={{ flex: '0 0 auto' }}>
      <circle cx={c} cy={c} r={r} fill="none" stroke="currentColor" strokeOpacity={0.35} />
      {/* The beam's wedge, centred on the azimuth. */}
      <path d={`M ${c} ${c} L ${x1} ${y1} A ${r - 1} ${r - 1} 0 0 1 ${x2} ${y2} Z`} fill="currentColor" fillOpacity={0.18} />
      {/* The rose: a tick every 30°, the four cardinal ones longer. */}
      {TICKS.map((d) => {
        const [ox, oy] = at(c, r, d)
        const [ix, iy] = at(c, r - (d % 90 === 0 ? size * 0.2 : size * 0.1), d)
        return <line key={d} x1={ox} y1={oy} x2={ix} y2={iy} stroke="currentColor" strokeOpacity={d === 0 ? 0.9 : 0.45} strokeWidth={d % 90 === 0 ? 1.2 : 0.8} />
      })}
      <line x1={c} y1={c} x2={nx} y2={ny} stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
      <circle cx={c} cy={c} r={1.4} fill="currentColor" />
    </svg>
  )
}
