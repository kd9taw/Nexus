// THE MAP STYLE ROW of the 2-D map's Layers panel (Connect's map and the APRS map): Auto (the map follows
// the UI theme) or a style to pin: Atlas, Dusk or Night. What each choice stores and the precedence
// are features/mapStyle's; this is only the control. The 3-D globe's panel has no such row: it keeps its
// photographs of the Earth.
import { mapStyleOptions, mapStylePick, mapStyleShown, type MapStyle, type MapStyleOption } from '../features/mapStyle'
import { t } from '../i18n'

const LABEL: Record<MapStyleOption, () => string> = {
  auto: () => t('map.style.auto'),
  atlas: () => t('map.style.atlas'),
  dusk: () => t('map.style.dusk'),
  night: () => t('map.style.night'),
}

export function MapStylePick({
  pick,
  onPick,
  segments = false,
}: {
  pick: MapStyle | null
  onPick: (pick: MapStyle | null) => void
  /** Drawn as one button per style (a host's bar) instead of the Layers panel's row: the same options, the
   *  same stored pick. */
  segments?: boolean
}) {
  if (segments) {
    const shown = mapStyleShown(pick)
    return (
      <div className="map-proj map-style-segments" role="group" aria-label={t('map.style.label')} title={t('map.style.title')}>
        {mapStyleOptions().map((o) => (
          <button key={o} type="button" className={shown === o ? 'active' : ''} aria-pressed={shown === o} onClick={() => onPick(mapStylePick(o))}>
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
          value={mapStyleShown(pick)}
          onChange={(e) => onPick(mapStylePick(e.target.value as MapStyleOption))}
          title={t('map.style.title')}
        >
          {/* The <option> VALUES are the stored choices; only these labels are read. */}
          {mapStyleOptions().map((o) => (
            <option key={o} value={o}>
              {LABEL[o]()}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
