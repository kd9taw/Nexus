// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word is the catalogue's.
//
// THE MAP BAR'S LAYERS — the board's pinned layers as chips, then "Layers ▾": every layer of either engine in
// its four groups (features/conditions/mapLayers), each with its switch and, on the 2-D maps, its opacity. It
// writes the record of the map on screen (the 2-D map's for the board's intent, or the 3-D globe's) and hands
// the host a revision to bump, so the mounted map reads its layers again — the reach a layout always had.
//
// WHAT IT GUARANTEES
//   · EVERY LAYER IS REACHABLE from one menu, whatever the view. One the map on screen cannot draw stays in the
//     list, dashed, its switch disabled and its reason said (only in the 3-D view, only on the 2-D maps, outlines
//     not bundled yet) — never dropped.
//   · EVERY ROW SAYS WHAT ITS LAYER DRAWS (its tip), and a layer that is on with nothing to draw says why.
//   · IT CLOSES as every menu here does: a press outside, or Escape, which goes back to the button and keeps
//     propagating (Esc is also the stop, App's, and must get there).
//   · Nothing here transmits.
import { useEffect, useId, useRef, useState } from 'react'
import type { MapIntent } from '../MapView'
import { intentMapLayers, setIntentMapLayer, setIntentMapLayerOpacity } from '../../features/mapLayerTable'
import { loadGlobeLayers, setGlobeLayer } from '../../features/globeLayers'
import { MAP_LAYERS, MAP_LAYER_GROUPS, layerUnavailable, type MapLayerEntry, type MapLayerGroup } from '../../features/conditions/mapLayers'
import type { LayerNotes } from '../../features/layerNotes'
import { t } from '../../i18n'
import './conditions.css'

const GROUP_LABEL: Record<MapLayerGroup, () => string> = {
  sky: () => t('map.bar.group.sky'),
  prop: () => t('map.bar.group.prop'),
  stations: () => t('map.bar.group.stations'),
  reference: () => t('map.bar.group.reference'),
}

/** Whether a layer is on in the record of the map on screen. */
function isOn(entry: MapLayerEntry, intent: MapIntent, on3d: boolean): boolean {
  if (on3d) return entry.globe != null && loadGlobeLayers(true)[entry.globe]
  return entry.flat != null && intentMapLayers(intent)[entry.flat].visible
}

/** `notes`: why each layer that is on draws nothing now, by id, as the mounted map says it. */
export function MapLayersMenu({ intent, on3d, pins, notes = {}, onChanged }: { intent: MapIntent; on3d: boolean; pins: readonly string[]; notes?: LayerNotes; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [, setTick] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    // Escape inside the menu closes it and goes back to the button; it is not stopped, so App's stop hears it too.
    const root = rootRef.current
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      btnRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', onDown)
    root?.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      root?.removeEventListener('keydown', onKey)
    }
  }, [open])
  const changed = () => {
    setTick((n) => n + 1)
    onChanged()
  }
  const toggle = (entry: MapLayerEntry, on: boolean) => {
    const done = on3d ? entry.globe != null && setGlobeLayer(entry.globe, on) : entry.flat != null && setIntentMapLayer(intent, entry.flat, on)
    if (done) changed()
  }
  const drawable = MAP_LAYERS.filter((l) => layerUnavailable(l, on3d) == null)
  const onCount = drawable.filter((l) => isOn(l, intent, on3d)).length
  const flat = intentMapLayers(intent)
  const pinned = pins.map((p) => MAP_LAYERS.find((l) => l.id === p)).filter((l): l is MapLayerEntry => l != null)
  return (
    <div className="map-bar-layers" ref={rootRef}>
      {/* The menu first: its face ("Layers 16/27") names the group the chips after it belong to. */}
      <button
        type="button"
        ref={btnRef}
        className={`map-bar-layers-btn${open ? ' active' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? `${id}-pop` : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {t('map.bar.layers', { on: onCount, all: drawable.length })}
      </button>
      {pinned.map((l) => {
        const why = layerUnavailable(l, on3d)
        const on = why == null && isOn(l, intent, on3d)
        return (
          <button
            key={l.id}
            type="button"
            className={`map-bar-pin${on ? ' active' : ''}`}
            data-unavailable={why ? '' : undefined}
            aria-pressed={on}
            aria-disabled={why ? true : undefined}
            title={why ?? (on ? notes[l.id] : undefined) ?? l.tip()}
            onClick={() => why == null && toggle(l, !on)}
          >
            {l.label()}
          </button>
        )
      })}
      {open && (
        <div
          className="map-bar-layers-pop"
          id={`${id}-pop`}
        >
          {MAP_LAYER_GROUPS.map((g) => (
            <fieldset key={g} className="map-bar-group">
              <legend>{GROUP_LABEL[g]()}</legend>
              {MAP_LAYERS.filter((l) => l.group === g).map((l) => {
                const why = layerUnavailable(l, on3d)
                const on = why == null && isOn(l, intent, on3d)
                return (
                  <div key={l.id} className="map-bar-layer" data-unavailable={why ? '' : undefined} data-layer={l.id} data-note={on && notes[l.id] ? '' : undefined}>
                    <label title={why ?? l.tip()}>
                      <input type="checkbox" checked={on} disabled={why != null} onChange={(e) => toggle(l, e.target.checked)} />
                      {l.label()}
                    </label>
                    {why ? (
                      <span className="map-bar-layer-why">{why}</span>
                    ) : !on3d && l.flat && l.flat !== 'onlyStation' ? (
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={flat[l.flat].opacity}
                        aria-label={t('map.layer.opacity.aria', { layer: l.label() })}
                        onChange={(e) => {
                          if (setIntentMapLayerOpacity(intent, l.flat!, Number(e.target.value))) changed()
                        }}
                      />
                    ) : null}
                    {on && notes[l.id] && <span className="map-bar-layer-why">{notes[l.id]}</span>}
                  </div>
                )
              })}
            </fieldset>
          ))}
        </div>
      )}
    </div>
  )
}
