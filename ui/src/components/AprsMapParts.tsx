// THE APRS MAP'S OWN DOM, over and under MapView's canvas: the counted circles as buttons (the canvas paints them; a
// canvas has nothing for a keyboard or a screen reader to land on), the list of stations at one position, the one-time
// offer of the street map, and the key.
import { useEffect, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import { t } from '../i18n'
import { fmtDistanceKm, type Units } from '../units'
import { DEFAULT_KM } from '../features/streetMaps'
import type { MarkGroup } from '../features/aprsMapView'

/** The circles, one button on each. The box lets the pointer through to the canvas, which hit-tests the circles as it
 *  does the stations, so a drag or a wheel that starts on one still moves the map. One Tab stop: the arrow keys go from
 *  circle to circle. */
export function AprsGroupButtons({
  groups,
  lists,
  boxRef,
  onPress,
}: {
  groups: readonly MarkGroup[]
  /** The ones a press lists rather than zooms in on. */
  lists: ReadonlySet<string>
  boxRef: React.RefObject<HTMLDivElement>
  onPress: (id: string) => void
}) {
  const [stop, setStop] = useState<string | null>(null)
  const current = groups.some((g) => g.id === stop) ? stop : (groups[0]?.id ?? null)
  // A press takes its circle apart: the focus stays with the circles rather than falling back to the page.
  const held = useRef(false)
  useEffect(() => {
    if (held.current && !boxRef.current?.contains(document.activeElement)) boxRef.current?.focus({ preventScroll: true })
    held.current = false
  }, [groups, boxRef])
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step || groups.length === 0) return
    e.preventDefault()
    const i = groups.findIndex((g) => g.id === current)
    const next = groups[(i + step + groups.length) % groups.length]
    setStop(next.id)
    boxRef.current?.querySelector<HTMLElement>(`[data-group="${CSS.escape(next.id)}"]`)?.focus({ preventScroll: true })
  }
  return (
    <div ref={boxRef} className="aprs-groups" role="group" aria-label={t('aprs.map.group.aria')} tabIndex={-1} onKeyDown={onKeyDown}>
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          data-group={g.id}
          tabIndex={g.id === current ? 0 : -1}
          aria-label={lists.has(g.id) ? t('aprs.map.group.hoverList', { count: g.keys.length }) : t('aprs.map.group.hover', { count: g.keys.length })}
          style={{ left: g.x - g.r, top: g.y - g.r, width: 2 * g.r, height: 2 * g.r }}
          onFocus={() => setStop(g.id)}
          onClick={(e) => {
            held.current = document.activeElement === e.currentTarget
            onPress(g.id)
          }}
        />
      ))}
    </div>
  )
}

/** The stations one position holds, where zooming in cannot part them. Escape closes it, as it does the station card;
 *  it is also the screen's stop, which hears it first (useEscStop). */
export function AprsGroupList({ calls, onPick, onClose }: { calls: readonly string[]; onPick: (call: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  const title = t('aprs.map.group.list', { count: calls.length })
  return (
    <div
      ref={ref}
      className="aprs-group-list"
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className="aprs-group-list-head">
        <span>{title}</span>
        <button type="button" className="map-chrome-btn" onClick={onClose} aria-label={t('aprs.map.group.close')} title={t('aprs.map.group.close')}>
          <X size={13} aria-hidden="true" />
        </button>
      </div>
      <ul>
        {calls.map((call) => (
          <li key={call}>
            <button type="button" onClick={() => onPick(call)}>
              {call}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Put away for good, on this computer, whichever window showed it (storage-scope.test.ts). */
export const STREET_OFFER_KEY = 'nexus.aprs.streetOffer'
const putAway = () => {
  try {
    return localStorage.getItem(STREET_OFFER_KEY) === '0'
  } catch {
    return false
  }
}
/** THE STREET MAP, OFFERED ONCE: what it is, the usual size, and a button to the download sheet. It reads nothing from
 *  the map's host: the exact size is the sheet's to ask for. The sizes are those measured for the sheet's default
 *  square, in the country and in a large city. */
export function StreetOffer({ units, onGet }: { units: Units; onGet: () => void }) {
  const [gone, setGone] = useState(putAway)
  if (gone) return null
  return (
    <div className="aprs-street-offer" role="note">
      <p>
        <strong>{t('aprs.map.street.title')}</strong> {t('aprs.map.street.body', { dist: fmtDistanceKm(DEFAULT_KM, units) })}
      </p>
      <button type="button" className="map-chrome-btn aprs-street-get" onClick={onGet}>
        <Download size={13} aria-hidden="true" /> {t('aprs.map.street.get')}
      </button>
      <button
        type="button"
        className="map-chrome-btn"
        aria-label={t('aprs.map.street.dismiss')}
        title={t('aprs.map.street.dismiss')}
        onClick={() => {
          setGone(true)
          try {
            localStorage.setItem(STREET_OFFER_KEY, '0')
          } catch {
            // Not kept: it stays away until the screen is next opened.
          }
        }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  )
}

/** THE KEY, in the strip under the map (`.map-keys`, as under Conditions' maps). The samples are drawn as
 *  features/aprsMapDraw draws the marks. */
export function AprsMapKey() {
  const item = (sample: string, words: string, mark?: string) => (
    <span className="map-key">
      <span className={`aprs-key ${sample}`} aria-hidden="true">
        {mark}
      </span>
      <span>{words}</span>
    </span>
  )
  return (
    <div className="map-legend">
      {item('rf', t('aprs.map.key.rf'))}
      {item('inet', t('aprs.map.key.inet'))}
      {item('both', t('aprs.map.key.both'))}
      {item('moving', t('aprs.map.key.moving'))}
      {item('age', t('aprs.map.key.age'))}
      {item('inet count', t('aprs.map.key.group'), '5')}
    </div>
  )
}
