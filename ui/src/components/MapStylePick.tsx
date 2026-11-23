// THE MAP STYLE ROW of the 2-D map's Layers panel (Connect's map and the APRS map): Atlas or Dark,
// and, under a dark built-in theme, that theme's own map. What each choice stores and the precedence
// are features/mapStyle's; this is only the control. The 3-D globe's panel has no such row: it keeps its
// photographs of the Earth.
import { useSkinActive } from '../useSkin'
import { mapStyleOptions, mapStylePick, mapStyleShown, type MapStyle, type MapStyleOption } from '../features/mapStyle'
import { t } from '../i18n'

const LABEL: Record<MapStyleOption, () => string> = {
  theme: () => t('map.style.theme'),
  atlas: () => t('map.style.atlas'),
  dark: () => t('map.style.dark'),
  night: () => t('map.style.night'),
}

export function MapStylePick({
  pick,
  onPick,
  theme = 'light',
  segments = false,
}: {
  pick: MapStyle | null
  onPick: (pick: MapStyle | null) => void
  theme?: 'light' | 'dark'
  /** Drawn as one button per style (a host's bar) instead of the Layers panel's row: the same options, the
   *  same stored pick. */
  segments?: boolean
}) {
  const skin = useSkinActive()
  if (segments) {
    const shown = mapStyleShown(pick, skin, theme)
    return (
      <div className="map-proj map-style-segments" role="group" aria-label={t('map.style.label')} title={t('map.style.title')}>
        {mapStyleOptions(skin).map((o) => (
          <button key={o} type="button" className={shown === o ? 'active' : ''} aria-pressed={shown === o} onClick={() => onPick(mapStylePick(o, skin, theme))}>
            {LABEL[o]()}
          </button>
        ))}
      </div>
    )
  }
  return (
    <div className="map-layer map-style">
      <label>
        {/* One line, whatever the select leaves it: the row's flex would otherwise wrap the words. */}
        <span className="map-style-label">{t('map.style.label')}</span>
        <select
          className="map-style-pick"
          value={mapStyleShown(pick, skin, theme)}
          onChange={(e) => onPick(mapStylePick(e.target.value as MapStyleOption, skin, theme))}
          title={t('map.style.title')}
        >
          {/* The <option> VALUES are the stored choices; only these labels are read. */}
          {mapStyleOptions(skin).map((o) => (
            <option key={o} value={o}>
              {LABEL[o]()}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
