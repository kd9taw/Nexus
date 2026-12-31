// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word is the catalogue's.
//
// THE CONDITIONS MAP — the map picker over whichever map is mounted (the 2-D map, the 3-D globe, the street
// map), as ONE component, so the Conditions screen draws it in its layout's middle or in a board's cell, and a
// board elsewhere (the side stage) draws the same map. Moved whole out of ConnectView; what it does is what
// that view did:
//
//   · THE MAP PICK — Globe (the 2-D orthographic globe) · 3D (the WebGL globe) · Flat · Beam · Street: one
//     picker. PER SURFACE and PER INTENT (a board keeps an intent's record): stored in the intent's record
//     (features/intentMapSettings). A record not yet written on this window opens on `defaultMap`.
//   · 3D needs a GPU that can carry the textured globe AND a WebGL 2 context (gpuCapableForGlobe,
//     webgl2ForGlobe). Without both the choice stays in the row, unavailable and saying why, and a stored 3D
//     pick shows Globe — without discarding the stored pick — and says so above the map.
//   · THE STREET MAP (features/streetMaps): offered on the desktop, never on the Remote page. It draws the
//     installed pack that holds the station, else the newest. A stored Street pick that cannot draw here
//     shows Flat and says why, without discarding the pick; a press without a pack opens the download sheet,
//     never a map that cannot draw.
//   · THE PICKER IS ONE NODE above whichever renderer is mounted, so it can never vanish with the 2-D map
//     when 3D mounts.
//   · A POP-OUT KEEPS WHAT IT SHOWS: the first time a window other than the main one shows the map, its pick
//     for the intent becomes its own (keepIntentSetup).
//   · The host learns whether the 3-D globe is on screen (`onMap3d`): full screen is the 2-D map's, and a
//     layout that turns a layer on writes it into the record of the map on screen.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { NeedTag, PropagationSnapshot, Station } from '../../types'
import type { Theme } from '../../useTheme'
import type { LatLon } from '../../grid'
import type { FlareNoaa } from '../../flareNow'
import type { DayScrub } from '../prop/PathDayStrip'
import { gpuCapableForGlobe, webgl2ForGlobe } from '../../gpu'
import { gridToLatLon } from '../../grid'
import { packFor, useStreetMaps } from '../../features/streetMaps'
import { keepIntentSetup, loadIntentSetup, saveIntentSetup, type MapChoice } from '../../features/intentMapSettings'
import { surfaceId } from '../../features/windowScope'
import { zonePair } from '../../features/zoneTime'
import { GlobeGuard } from '../GlobeGuard'
import { MapView, type MapIntent } from '../MapView'
import { intentMapLayers } from '../../features/mapLayerTable'
import { MapPicker, ALL_MAP_CHOICES, STREET_MAP_CHOICES } from '../MapPicker'
import { StreetDownloadSheet } from '../StreetDownloadSheet'
import { MapLayersMenu } from './MapLayersMenu'
import { MapStylePick } from '../MapStylePick'
import type { LayerNotes } from '../../features/layerNotes'
import { useMapStyle } from '../../features/mapStyle'
import './conditions.css'
import { mufAt } from '../../features/conditions/mufContours'
import { vhfSnapshot } from '../../features/conditions/vhfOnly'
import type { PaneContext } from './paneContext'
import { t } from '../../i18n'
// The 3-D WebGL globe is LAZY-loaded: three.js only downloads when an operator turns on 3-D mode, so the
// 2-D default (which runs anywhere) never pays for it.
const Globe3D = lazy(() => import('../Globe3D'))

export interface ConditionsMapProps {
  intent: MapIntent
  /** The view a record not yet written on this window opens on. */
  defaultMap?: MapChoice
  /** The zoom the beam map opens on and Reset returns to, for a board about the region round the grid. */
  homeZoom?: number
  myGrid: string
  /** The operator's callsign, for the tag that marks their station. */
  myCall: string
  theme: Theme
  stations: Station[]
  /** The snapshot the map draws (Conditions counts its "hearing you" dots from Getting Out's Start fresh). */
  prop: PropagationSnapshot | null
  selectedCall: string | null
  onSelectCall: (call: string | null) => void
  needByCall: Map<string, NeedTag>
  onWorkSpot?: (t: { call: string; band: string; mode: string | null; freqMhz: number | null }) => void
  onSelectSat?: (name: string) => void
  focusBand: string | null
  onFocusBand: (band: string) => void
  /** The path outlook for the selection, else the bands' (the boxes' pane context). */
  outlook: PaneContext['pathPred']
  muf: PaneContext['muf']
  xrayLong: number | null
  flareNoaa: FlareNoaa | null
  /** The hour a Path over the day strip is scrubbed to, and the way back to now. */
  dayScrub?: DayScrub | null
  onDayScrub?: (s: DayScrub | null) => void
  onFullChange?: (full: boolean) => void
  /** Bumped when a host wrote layers into the record: the mounted map reads them again. */
  layersRev?: number
  /** Whether the 3-D globe is the map on screen. */
  onMap3d?: (on: boolean) => void
  /** The board's pinned layers: given, the bar carries them and the Layers menu (a board host); absent, the
   *  map keeps only its own Layers panel (the dashboard window's and the TV page's layouts). */
  pins?: readonly string[]
  /** The host's own bar (the Conditions screen's one top bar): given, the map's controls (the views, the map
   *  style, the pinned layers and the Layers menu) are drawn THERE, the same controls with the same handlers,
   *  and the cell keeps only what the map has to say (a stand-in's reason, the scrubbed hour). `null` while
   *  the host's bar is not mounted yet: nothing is drawn for that frame. Absent, the bar stands over the map. */
  barSlot?: HTMLElement | null
}

export function ConditionsMap({
  intent,
  defaultMap = 'globe',
  homeZoom,
  myGrid,
  myCall,
  theme,
  stations,
  prop: propIn,
  selectedCall,
  onSelectCall,
  needByCall,
  onWorkSpot,
  onSelectSat,
  focusBand,
  onFocusBand,
  outlook,
  muf,
  xrayLong,
  flareNoaa,
  dayScrub = null,
  onDayScrub,
  onFullChange,
  layersRev = 0,
  onMap3d,
  pins,
  barSlot,
}: ConditionsMapProps) {
  const [mapStyle, setMapStyle] = useMapStyle()
  // The 6m/VHF board's map draws only the spots and openings on 6 m and up (features/conditions/vhfOnly), on
  // every renderer.
  const prop = useMemo(() => (intent === 'vhf' ? vhfSnapshot(propIn) : propIn), [intent, propIn])
  // The bar's own writes into the map's record: added to the host's revision, so the map reads them again.
  const [ownRev, setOwnRev] = useState(0)
  const rev = layersRev + ownRev
  // Why each layer that is on draws nothing now, as the map on screen says it, for the bar's Layers menu.
  const [layerNotes, setLayerNotes] = useState<LayerNotes>({})
  const [gpuOk] = useState(() => gpuCapableForGlobe() && webgl2ForGlobe())
  const [mapPick, setMapPick] = useState<MapChoice>(() => loadIntentSetup(intent)?.map ?? defaultMap)
  // PER-INTENT MAP PICK: every pick is stored as it is made, so the intent being left already has its own;
  // the next one comes back on its pick, or on its default (during render, React's "adjust state when a prop
  // changes", so nothing paints the last intent's map first).
  const [pickIntent, setPickIntent] = useState(intent)
  if (intent !== pickIntent) {
    setPickIntent(intent)
    setMapPick(loadIntentSetup(intent)?.map ?? defaultMap)
  }
  const map3d = mapPick === '3d' && gpuOk
  useEffect(() => onMap3d?.(map3d), [map3d, onMap3d])
  const streetMaps = useStreetMaps()
  const streetOffered = streetMaps.offered === true
  const streetPack = streetOffered ? packFor(streetMaps.packs, gridToLatLon(myGrid)) : null
  const streetCanDraw = streetOffered && streetMaps.webgl2 && streetPack != null
  const streetKnown = streetMaps.offered === false || (streetMaps.offered === true && streetMaps.packs !== null)
  const streetWhy =
    mapPick !== 'street' || streetCanDraw || !streetKnown
      ? null
      : !streetOffered
        ? t('map.street.standIn.hidden')
        : !streetMaps.webgl2
          ? t('map.street.standIn.noWebgl2')
          : t('map.street.standIn.noPack')
  const [sheetOpen, setSheetOpen] = useState(false)
  // Where the 2-D map's centre was when it last drew (MapView `centreRef`), for the sheet.
  const mapCentreRef = useRef<LatLon | null>(null)
  const shownPick: MapChoice =
    mapPick === '3d' && !gpuOk ? 'globe' : mapPick === 'street' && !streetCanDraw ? 'world' : mapPick
  const chooseMap = (choice: MapChoice) => {
    if (choice === '3d' && !gpuOk) return
    if (choice === 'street') {
      if (!streetOffered || !streetMaps.webgl2) return
      if (!streetPack) {
        setSheetOpen(true)
        return
      }
    }
    setMapPick(choice)
    saveIntentSetup(intent, { map: choice })
  }
  // A POP-OUT KEEPS WHAT IT SHOWS (see the header). The main window reads only its own values.
  useEffect(() => {
    if (surfaceId() === 'main') return
    keepIntentSetup(intent, mapPick)
  }, [intent, mapPick])
  // THE MUF AT YOUR QTH (the operator's drawing): the MUF rings' field read at the station, with the bands it
  // opens, while the rings are drawn on the 2-D map. Nothing where the field has no value there.
  const me = gridToLatLon(myGrid)
  const qthMuf = pins && !map3d && me && intentMapLayers(intent).mufBands.visible ? mufAt(muf, me.lat, me.lon) : null
  const inBar = barSlot !== undefined
  const hasNote = (dayScrub != null && !map3d) || streetWhy != null || (mapPick === '3d' && !gpuOk)
  const controls = (
    <MapPicker
      choices={streetOffered ? STREET_MAP_CHOICES : ALL_MAP_CHOICES}
      value={shownPick}
      onPick={chooseMap}
      threeDUnavailable={!gpuOk}
      street={
        streetOffered
          ? {
              installed: streetPack != null,
              percent: streetMaps.download.state === 'running' ? streetMaps.download.percent : null,
              unavailable: streetMaps.webgl2 ? null : t('map.street.noWebgl2'),
            }
          : undefined
      }
    />
  )
  const layersMenu = pins && <MapLayersMenu intent={intent} on3d={map3d} pins={pins} notes={layerNotes} onChanged={() => setOwnRev((n) => n + 1)} />
  const notes = (
    <>
        {/* The 3-D globe draws now only, so the note (and the scrubbed map) is the 2-D map's. */}
        {dayScrub && !map3d && (
          <span className="connect-map-note pd-map-note" role="status">
            {t('pathDay.scrub.map', { time: zonePair(Math.floor(dayScrub.ms / 3_600_000) * 3600) })}{' '}
            <button type="button" className="pd-map-now" onClick={() => onDayScrub?.(null)}>
              {t('pathDay.scrub.back')}
            </button>
          </span>
        )}
        {streetWhy && (
          <span className="connect-map-note" role="status">
            {streetWhy}
          </span>
        )}
        {/* A 3D PICK THIS MACHINE CANNOT DRAW RIGHT NOW is shown as Globe, and said so for as long as Globe
            stands in: whether 3D can draw is asked once, when the map opens. */}
        {mapPick === '3d' && !gpuOk && (
          <span className="connect-map-note" role="status">
            {t('connect.globe3d.standIn')}
          </span>
        )}
    </>
  )
  return (
    <>
      {qthMuf && (
        <div className="map-muf-card" role="status" data-rev={rev}>
          <span className="map-muf-card-head">{t('map.muf.qth.head')}</span>
          <span className="map-muf-card-value">{t('map.muf.qth.value', { mhz: qthMuf.mhz.toFixed(1) })}</span>
          <span className="map-muf-card-line">
            {qthMuf.edge ? t('map.muf.qth.edge', { band: qthMuf.edge, open: qthMuf.open.length }) : t('map.muf.qth.none')}
          </span>
        </div>
      )}
      {inBar ? (
        <>
          {barSlot &&
            createPortal(
              <>
                <span className="map-bar-lead">{t('conditions.map.title')}</span>
                {controls}
                {/* The 2-D map's style, beside its views: the same pick the map's own Layers panel offers. */}
                {!map3d && <MapStylePick pick={mapStyle} onPick={setMapStyle} segments />}
                {layersMenu}
              </>,
              barSlot,
            )}
          {hasNote && <div className="connect-map-bar connect-map-notes">{notes}</div>}
        </>
      ) : (
        <div className="connect-map-bar">
          {controls}
          {layersMenu}
          {notes}
        </div>
      )}
      {map3d ? (
        // A globe that fails once drawn leaves the cell to a note; the picker above still works.
        <GlobeGuard noWebgl2={t('globe.unsupported')} failed={t('globe.failed')}>
          <Suspense fallback={<div className="globe3d-loading">{t('connect.globe3d.loading')}</div>}>
            <Globe3D
              myGrid={myGrid}
              myCall={myCall}
              theme={theme}
              prop={prop}
              selectedCall={selectedCall}
              onSelectCall={onSelectCall}
              outlook={outlook}
              onBandClick={onFocusBand}
              activeBand={focusBand}
              muf={muf}
              xrayLong={xrayLong}
              flareNoaa={flareNoaa}
              stations={stations}
              needByCall={needByCall}
              layersRev={rev}
              onLayerNotes={setLayerNotes}
            />
          </Suspense>
        </GlobeGuard>
      ) : (
        <MapView
          myGrid={myGrid}
          myCall={myCall}
          theme={theme}
          stations={stations}
          prop={prop}
          selectedCall={selectedCall}
          onSelectCall={onSelectCall}
          needByCall={needByCall}
          intent={intent}
          projection={shownPick === '3d' ? 'globe' : shownPick}
          homeZoom={homeZoom}
          streetPack={shownPick === 'street' ? (streetPack ?? undefined) : undefined}
          centreRef={mapCentreRef}
          onWorkSpot={onWorkSpot}
          onSelectSat={onSelectSat}
          focusBand={focusBand}
          onFocusBand={onFocusBand}
          outlook={outlook}
          scrubMs={dayScrub?.ms ?? null}
          muf={muf}
          xrayLong={xrayLong}
          flareNoaa={flareNoaa}
          onFullChange={onFullChange}
          layersRev={rev}
          boardHost={inBar}
          onLayerNotes={setLayerNotes}
        />
      )}
      {streetOffered && (
        <StreetDownloadSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          myGrid={myGrid}
          mapCentre={sheetOpen && !map3d ? mapCentreRef.current : null}
          onInstalled={() => {
            // A download asked for from the picker shows the map it brought, as soon as it is in.
            setSheetOpen(false)
            setMapPick('street')
            saveIntentSetup(intent, { map: 'street' })
          }}
        />
      )}
    </>
  )
}
