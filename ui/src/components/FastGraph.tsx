// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts): its one
// operator-visible string — the canvas's accessible name — is in the catalog. The callsigns
// and the second ticks drawn into the bitmap are data and a measurement scale.
import { useEffect, useRef } from 'react'
import { getFastPower } from '../api'
import type { DecodeRow } from '../types'
import { t } from '../i18n'
import { bakeLut, WF_DB_SPAN } from '../waterfall'
import { MSK144_FTOL_DEFAULT_HZ } from '../msk144'

/**
 * The Fast Graph — MSK144's display, replacing the frequency waterfall while that tier is
 * active.
 *
 * WHY A TIME AXIS. On a meteor-scatter mode every signal sits at 1500 Hz and lives for
 * milliseconds, so a frequency waterfall shows one unmoving stripe and the actual event — the
 * ping — is invisible (operator report, martho24: "you don't need a 3 kHz display, you need a
 * 15/30/60 second display"). WSJT-X hides its waterfall in MSK144 and shows exactly this graph
 * (`widgets/fastplot.cpp`): X = seconds across ONE T/R period, a green power-vs-time trace,
 * current period on top and the previous period below it, so a ping that just ended stays
 * on screen a full period for reading and pouncing.
 *
 * THE FREQUENCY PICTURE. Above each period's trace WSJT-X draws 0–3 kHz against the same time
 * axis, 64 rows with frequency upward (`fastplot.cpp:177-186`, `drawPoint(j, 64-i)` from
 * `hspec.f90`'s `s(0:63,jh)`; the curve follows at `:188-197`). So does this: the power trace
 * says WHEN a ping came, the picture says WHERE, and where is what F Tol is about. A station
 * 120 Hz off the 1500 Hz centre is not decoded at F Tol 50, and nothing but this picture shows
 * it sitting outside the window. The receive centre (a solid line) and the two edges of the
 * F Tol window (dashed) are drawn across it; they are this program's marks, WSJT-X draws none.
 * Each sample brings its own column (`FastPowerSample.spec`).
 *
 * DATA: raw 20 ms RMS samples from the rx-dsp thread (`get_fast_power`, meter bus, no engine
 * mutex — pings must keep rendering while the engine is busy with a boundary decode). The raw
 * series, not the ballistics-shaped level meter: a ping IS the fast attack the meter smooths
 * away. Decode markers ride `DecodeRow.dtSec`, which on MSK144 is the ping time within the
 * period — the T column, not a clock skew.
 */
interface Props {
  /** T/R period in seconds (the msk144PeriodS setting: 5/10/15/30). */
  periodS: number
  /** Current-period decodes; each paints a tick + callsign at its T. */
  decodes?: DecodeRow[]
  theme: string
  /** The Rx marker, Hz: the centre of the decoder's search (1400–1600 on MSK144). */
  rxHz?: number
  /** F Tol, Hz: the search reaches this far either side of `rxHz`. */
  ftolHz?: number
}

/** Floor of the dB scale — a tick RMS below this draws at the baseline. ~S0 audio. */
const DB_FLOOR = -60
const POLL_MS = 100
/** The picture's rows and span: WSJT-X's 64 rows over 0–3 kHz (`hspec.f90`), as the samples bring them. */
const SPEC_BINS = 64
const SPEC_HI_HZ = 3000
/** The rx-dsp tick the samples come at, ms: one column of the picture each. */
const TICK_MS = 20
/** The picture's share of a period's panel: WSJT-X gives it 64 rows over a 30-row curve. */
const SPEC_SHARE = 0.64
/** What the picture shows above its floor, dB, in the samples' units (255 = `WF_DB_SPAN` dB). The
 *  floor is the quiet level of what is on screen, so band noise is dark and a ping is bright
 *  whatever the audio level; fixed, a quiet card drew nothing and a hot one drew a white sheet. */
const SPEC_WINDOW = (40 / WF_DB_SPAN) * 255
/** A dark display in both themes (DISPLAY WELLS), so one palette: the dark theme's waterfall's. */
const LUT = bakeLut('inferno')
/** The marks over the picture: the receive centre in the receive green, the F Tol edges paler. Thin
 *  and faint across the picture, which at the strip's usual height has under 50 rows of screen for
 *  3 kHz, so a line at full strength would hide the signal it marks; solid at both ends, clear of
 *  the picture's middle, where the window is a bar as tall as F Tol reaches. */
const CENTRE_INK = 'rgba(80,220,120,0.5)'
const EDGE_INK = 'rgba(235,240,245,0.32)'
const CENTRE_END = 'rgb(80,220,120)'
const WINDOW_END = 'rgba(235,240,245,0.9)'

/** One period's picture: `cols` columns of `SPEC_BINS` raw levels (0..255), column by column. */
interface Picture {
  cols: number
  /** `cols * SPEC_BINS`, bin 0 (0 Hz) first in each column. */
  levels: Uint8Array
  /** Which columns a sample has filled. */
  filled: Uint8Array
  any: boolean
  /** The last column filled, so a column a late tick skipped is not left dark. */
  last: number
}
const newPicture = (periodS: number): Picture => {
  const cols = Math.max(1, Math.round((periodS * 1000) / TICK_MS))
  return { cols, levels: new Uint8Array(cols * SPEC_BINS), filled: new Uint8Array(cols), any: false, last: -1 }
}

export function FastGraph({ periodS, decodes, theme, rxHz, ftolHz }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const periodRef = useRef(periodS)
  periodRef.current = periodS
  const decodesRef = useRef(decodes)
  decodesRef.current = decodes
  const marksRef = useRef({ rxHz, ftolHz })
  marksRef.current = { rxHz, ftolHz }
  /** The current frame's painter, for a repaint that no new sample asked for. */
  const redrawRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let running = true
    /** Samples of the CURRENT period and the PREVIOUS one, as (secIntoPeriod, dbNorm 0..1). */
    let cur: Array<[number, number]> = []
    let prev: Array<[number, number]> = []
    /** The frequency pictures of the same two periods. */
    let curPic = newPicture(periodRef.current)
    let prevPic = newPicture(periodRef.current)
    // The pictures are scaled onto the display from a canvas of their own size, one pixel a level.
    const off = document.createElement('canvas')
    const offCtx = off.getContext('2d')
    let lastSeq = 0
    let lastPeriodIndex = -1

    // Device-pixel sizing, the Waterfall.tsx pattern (reduced: this strip re-renders whole
    // frames each poll, so a retained bitmap buys nothing).
    let devW = 0
    let devH = 0
    const ro = new ResizeObserver((entries) => {
      const dpcb = entries[0]?.devicePixelContentBoxSize?.[0]
      const dpr = window.devicePixelRatio || 1
      const rect = canvas.getBoundingClientRect()
      devW = Math.max(1, dpcb ? dpcb.inlineSize : Math.round(rect.width * dpr))
      devH = Math.max(1, dpcb ? dpcb.blockSize : Math.round(rect.height * dpr))
      canvas.width = devW
      canvas.height = devH
      draw()
    })
    ro.observe(canvas)

    const norm = (rms: number) => {
      // 0..1 linear RMS → 0..1 over a fixed dB window above the floor. Fixed, not auto-fit:
      // the whole point (as with the rig scope's SCOPE_WINDOW_DB) is that a strong ping draws
      // TALL and a weak one draws short.
      const db = 20 * Math.log10(Math.max(rms, 1e-6))
      return Math.max(0, Math.min(1, (db - DB_FLOOR) / -DB_FLOOR))
    }

    /** A sample's column into its period's picture; a tick or two that came late is bridged. */
    const fillColumn = (pic: Picture, secIntoPeriod: number, spec: string) => {
      if (spec.length < SPEC_BINS * 2) return
      const col = Math.min(pic.cols - 1, Math.floor((secIntoPeriod / periodRef.current) * pic.cols))
      const from = pic.last >= 0 && col > pic.last && col - pic.last <= 4 ? pic.last + 1 : col
      for (let c = from; c <= col; c++) {
        for (let b = 0; b < SPEC_BINS; b++) pic.levels[c * SPEC_BINS + b] = parseInt(spec.substr(b * 2, 2), 16) || 0
        pic.filled[c] = 1
      }
      pic.any = true
      pic.last = col
    }

    /** The quiet level of what the pictures hold: the median of their filled columns' levels. */
    const quietLevel = () => {
      const hist = new Uint32Array(256)
      let n = 0
      for (const pic of [curPic, prevPic]) {
        if (!pic.any) continue
        for (let c = 0; c < pic.cols; c++) {
          if (!pic.filled[c]) continue
          for (let b = 0; b < SPEC_BINS; b++) hist[pic.levels[c * SPEC_BINS + b]]++
          n += SPEC_BINS
        }
      }
      let seen = 0
      for (let v = 0; v < 256; v++) {
        seen += hist[v]
        if (seen * 2 >= n) return v
      }
      return 0
    }

    /** One period's picture into its place: frequency upward, time across, as wide as the trace. */
    const drawPicture = (pic: Picture, y0: number, h: number, floor: number) => {
      if (!pic.any || !offCtx || h <= 0) return
      if (off.width !== pic.cols || off.height !== SPEC_BINS) {
        off.width = pic.cols
        off.height = SPEC_BINS
      }
      const img = offCtx.createImageData(pic.cols, SPEC_BINS)
      const px = img.data
      for (let c = 0; c < pic.cols; c++) {
        if (!pic.filled[c]) continue
        for (let b = 0; b < SPEC_BINS; b++) {
          const v = Math.max(0, Math.min(1, (pic.levels[c * SPEC_BINS + b] - floor) / SPEC_WINDOW))
          const l = Math.round(v * 255) * 4
          const o = ((SPEC_BINS - 1 - b) * pic.cols + c) * 4
          px[o] = LUT[l]
          px[o + 1] = LUT[l + 1]
          px[o + 2] = LUT[l + 2]
          px[o + 3] = 255
        }
      }
      offCtx.putImageData(img, 0, 0)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(off, 0, 0, pic.cols, SPEC_BINS, 0, y0, devW, h)
    }

    /** The receive centre and the F Tol window's two edges across a picture. */
    const drawMarks = (y0: number, h: number) => {
      const { rxHz: rx, ftolHz: ftol } = marksRef.current
      if (rx == null || h <= 0) return
      const tol = ftol ?? MSK144_FTOL_DEFAULT_HZ
      const line = (hz: number, ink: string, dash: number[]) => {
        if (hz < 0 || hz > SPEC_HI_HZ) return
        const y = y0 + h * (1 - hz / SPEC_HI_HZ)
        ctx.strokeStyle = ink
        ctx.lineWidth = Math.max(1, Math.round(devH / 400))
        ctx.setLineDash(dash)
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(devW, y)
        ctx.stroke()
      }
      const dash = Math.max(3, Math.round(devW / 200))
      line(rx - tol, EDGE_INK, [dash, dash])
      line(rx + tol, EDGE_INK, [dash, dash])
      line(rx, CENTRE_INK, [])
      ctx.setLineDash([])
      // At both ends: the window as a bar from Rx − F Tol to Rx + F Tol, the centre a tick through it.
      const yOf = (hz: number) => y0 + h * (1 - Math.max(0, Math.min(SPEC_HI_HZ, hz)) / SPEC_HI_HZ)
      const top = Math.round(yOf(rx + tol))
      const barH = Math.max(2, Math.round(yOf(rx - tol)) - top)
      const barW = Math.max(3, Math.round(devW / 320))
      const tickW = barW * 3
      const cy = Math.round(yOf(rx))
      for (const right of [false, true]) {
        ctx.fillStyle = WINDOW_END
        ctx.fillRect(right ? devW - barW : 0, top, barW, barH)
        ctx.fillStyle = CENTRE_END
        ctx.fillRect(right ? devW - tickW : 0, cy, tickW, Math.max(1, Math.round(devH / 400)))
      }
    }

    const drawPanel = (y0: number, h: number, pts: Array<[number, number]>, dim: boolean, grid: string) => {
      const period = periodRef.current
      ctx.strokeStyle = dim ? 'rgba(80,200,120,0.55)' : 'rgb(80,220,120)'
      ctx.lineWidth = Math.max(1, devH / 300)
      ctx.beginPath()
      let started = false
      for (const [t, v] of pts) {
        const x = (t / period) * devW
        const y = y0 + h - 1 - v * (h - 2)
        if (started) ctx.lineTo(x, y)
        else {
          ctx.moveTo(x, y)
          started = true
        }
      }
      if (started) ctx.stroke()
      // 1 s ticks along the panel base, the fastplot scale.
      ctx.fillStyle = grid
      for (let s = 1; s < period; s++) {
        const x = Math.round((s / period) * devW)
        ctx.fillRect(x, y0 + h - Math.max(3, h * 0.06), 1, Math.max(3, h * 0.06))
      }
    }

    const draw = () => {
      if (devW <= 0 || devH <= 0) return
      // A DARK DISPLAY IN BOTH THEMES (styles.css DISPLAY WELLS). The ground used to follow the
      // theme (`#f2f5f8` in light), under a trace, ticks and decode marks drawn for a dark ground
      // in every theme — white ticks on near-white. Read off this canvas, the MiniSpectrum
      // pattern; both tokens are declared in both themes (styles-wells.test.ts).
      const style = getComputedStyle(canvas)
      const grid = style.getPropertyValue('--well-grid').trim()
      ctx.fillStyle = style.getPropertyValue('--well-bg').trim()
      ctx.fillRect(0, 0, devW, devH)
      const half = Math.floor(devH / 2)
      // Each period's panel: its frequency picture over its power trace. A station that sends no
      // spectrum (one older than the picture) keeps the whole panel for the trace.
      const pictured = curPic.any || prevPic.any
      const floor = pictured ? quietLevel() : 0
      const panel = (y0: number, h: number, pts: Array<[number, number]>, pic: Picture, dim: boolean) => {
        const specH = pictured ? Math.round(h * SPEC_SHARE) : 0
        if (pictured) {
          drawPicture(pic, y0, specH, floor)
          drawMarks(y0, specH)
          // The picture's own scale: a tick at each whole kHz, on its left edge.
          ctx.fillStyle = grid
          for (let hz = 1000; hz < SPEC_HI_HZ; hz += 1000) ctx.fillRect(0, Math.round(y0 + specH * (1 - hz / SPEC_HI_HZ)), Math.max(4, Math.round(devW / 150)), 1)
        }
        drawPanel(y0 + specH, h - specH, pts, dim, grid)
      }
      panel(0, half - 1, cur, curPic, false)
      panel(half + 1, devH - half - 1, prev, prevPic, true)
      // divider
      ctx.fillStyle = grid
      ctx.fillRect(0, half - 1, devW, 1)
      // Decode markers on the CURRENT panel: a tick + callsign at each ping's T.
      const period = periodRef.current
      ctx.font = `${Math.max(9, Math.round(devH / 16))}px system-ui, sans-serif`
      for (const d of decodesRef.current ?? []) {
        const t = d.dtSec
        if (t == null || t < 0 || t > period) continue
        const x = (t / period) * devW
        ctx.fillStyle = 'rgba(255,200,80,0.9)'
        ctx.fillRect(Math.round(x), 0, 1, half - 1)
        const call = d.from ?? ''
        if (call) ctx.fillText(call, Math.min(x + 3, devW - 60), Math.max(12, devH / 16))
      }
    }

    const tick = async () => {
      if (!running) return
      try {
        const batch = await getFastPower(lastSeq)
        if (batch.length > 0) {
          lastSeq = batch[batch.length - 1].seq + 1
          const period = periodRef.current
          for (const s of batch) {
            // Period phase from wall clock, WSJT-X's own convention (periods align to UTC).
            const secIntoPeriod = (s.unixMs / 1000) % period
            const periodIndex = Math.floor(s.unixMs / 1000 / period)
            if (periodIndex !== lastPeriodIndex) {
              if (lastPeriodIndex !== -1) {
                prev = cur
                prevPic = curPic
              }
              cur = []
              curPic = newPicture(period)
              lastPeriodIndex = periodIndex
            }
            cur.push([secIntoPeriod, norm(s.rms)])
            if (s.spec) fillColumn(curPic, secIntoPeriod, s.spec)
          }
          draw()
        }
      } catch {
        /* transient IPC failure — next poll retries */
      }
      if (running) setTimeout(tick, POLL_MS)
    }
    void tick()
    redrawRef.current = draw

    return () => {
      running = false
      redrawRef.current = null
      ro.disconnect()
    }
    // run once; live props via refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A theme change repaints from the tokens at once. A quiet band brings no new sample, and
  // without this the old ground would stay up until one did.
  useEffect(() => {
    redrawRef.current?.()
  }, [theme, rxHz, ftolHz])

  return (
    <div className="fastgraph-wrap well" style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas
        ref={canvasRef}
        aria-label={t('fastGraph.aria')}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      />
    </div>
  )
}
