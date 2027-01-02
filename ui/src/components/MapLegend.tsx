// The map legends, shared by the 2-D map AND the 3-D globe so the two surfaces
// explain their dots identically (2D↔3D parity, operator report 2026-07-21 — the
// globe showed the data with no key to read it by). The 2-D map draws them in a strip
// under it, the globe in the same strip over its foot. Each sample is in one `.map-key` with its words, so
// neither parts them when it wraps.
//
// ⚠️ ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). The band names on the MUF
// ticks are technical tokens and stay here; every word is a catalog entry.
import { useMemo, type CSSProperties } from 'react'
import { sampleLut } from '../colormaps'
import { HEARD_ON_LIGHT, needColor } from '../features/mapMarks'
import { t } from '../i18n'
import type { NeedTag } from '../types'

/** `reach`: the Reach from here rings are drawn, so the legend says what they are, and that they are modelled.
 *  `glow`: the 3-D globe's stations are soft light, not dots, so each color's sample is a small glow there, and its
 *  two signal lines are whole, not dashed.
 *  `edge`: given on a light flat map, the dark edge of its marks: "heard" is a pale dot in it there, and the middle of
 *  "confirm" is as dark as on the map, so that the two are not both a ring round a pale middle. */
export function MapLegend({ reach = false, glow = false, edge }: { reach?: boolean; glow?: boolean; edge?: string } = {}) {
  const sample = (ink: string, flat: CSSProperties = { background: ink }) => (
    <span className={glow ? 'map-legend-dot glow' : 'map-legend-dot'} style={glow ? { background: `radial-gradient(circle, ${ink} 0 18%, transparent 72%)` } : flat} />
  )
  const need = (tag: NeedTag) => sample(needColor(tag)!)
  const stops = useMemo(() => {
    return Array.from({ length: 6 }, (_, i) => {
      const [r, g, b] = sampleLut('inferno', i / 5)
      return `rgb(${r}, ${g}, ${b}) ${(i / 5) * 100}%`
    }).join(', ')
  }, [])
  return (
    <div className="map-legend" aria-hidden="true">
      <span className="map-key">
        {need('NewEntity')}
        <span>{t('map.legend.newDxcc')}</span>
      </span>
      <span className="map-key">
        {need('NewBand')}
        <span>{t('map.legend.newBand')}</span>
      </span>
      <span className="map-key">
        {need('NewZone')}
        {need('NewMode')}
        <span>{t('map.legend.zoneMode')}</span>
      </span>
      <span className="map-key">
        {/* Gray, as worked is: an open ring, the mark the flat map draws for it. */}
        {sample(needColor('Confirm')!, { boxShadow: `inset 0 0 0 2px ${needColor('Confirm')}`, background: edge ?? 'transparent' })}
        <span>{t('map.legend.confirm')}</span>
      </span>
      <span className="map-key">
        <span className={glow ? 'map-legend-dot glow worked' : 'map-legend-dot worked'} />
        <span>{t('map.legend.worked')}</span>
      </span>
      {/* Neither needed nor worked: one pale ink on the flat maps, the globe's pale blue light on it. */}
      <span className="map-key">
        {sample(glow ? '#69a2df' : 'var(--text-dim)', edge ? { background: HEARD_ON_LIGHT, boxShadow: `0 0 0 1px ${edge}` } : undefined)}
        <span>{t('map.legend.heard')}</span>
      </span>
      {/* TX/RX path lines. A new visual encoding with no key is the exact complaint that
          created this legend, and the dash pattern is half the encoding (CVD-safe), so the
          swatches carry it rather than being two coloured bars. The globe draws both lines whole
          (its second half is the way the light runs along them), so its samples are whole too. */}
      <span className="map-key">
        <span className={glow ? 'map-legend-line tx whole' : 'map-legend-line tx'} />
        <span>{t('map.legend.txPath')}</span>
      </span>
      <span className="map-key">
        <span className={glow ? 'map-legend-line rx whole' : 'map-legend-line rx'} />
        <span>{t('map.legend.rxPath')}</span>
      </span>
      {reach && (
        // The map letters each ring with its band alone: what the solid and the dashed line are is said here.
        <>
          <span className="map-key">
            <span className="map-legend-line reach" />
            <span>{t('map.legend.reach')}</span>
          </span>
          <span className="map-key">
            <span className="map-legend-line skip" />
            <span>{t('map.legend.skip')}</span>
          </span>
        </>
      )}
      <span className="map-key">
        <span>{t('map.legend.opening')}</span>
        <span className="map-legend-bar" style={{ background: `linear-gradient(90deg, ${stops})` }} />
      </span>
      <span title={t('map.legend.heat.title')}>{t('map.legend.heat.label')}</span>
    </div>
  )
}

export function MufLegend() {
  const stops = Array.from({ length: 6 }, (_, i) => {
    const t = i / 5
    return `hsl(${(210 - 210 * t).toFixed(0)}, 85%, 55%) ${Math.round(t * 100)}%`
  }).join(', ')
  return (
    <div className="muf-legend" aria-hidden="true">
      <span className="muf-legend-title">{t('map.legend.muf.title')}</span>
      <span className="muf-legend-bar" style={{ background: `linear-gradient(90deg, ${stops})` }} />
      <span className="muf-legend-ticks">
        <span>40m</span>
        <span>20m</span>
        <span>15m</span>
        <span>10m</span>
      </span>
    </div>
  )
}
