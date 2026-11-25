// THE APRS DOCK — APRS's dock in its board frame: the message line over the beacon line (one row from xl), every
// field and both Send buttons the cockpit's own elements, on the cockpit's handlers.
//
// WHAT IT GUARANTEES
//   · SEND BEACON AND SEND MESSAGE ARE ALWAYS ON THEIR LINES. Send beacon stands on the beacon line, the dock's keep row
//     (`.cockpit-txdock-keep`, a direct child), at every width class; Send message ends the message line. Nothing here
//     hides either, and the dock draws no control of its own that sends: its one button is `Edit ▴`.
//   · THE BEACON'S FIELDS FOLD AT MD AND BELOW. There the line shows the beacon as text (its position and path) and the
//     fields stand behind `Edit ▴`; from lg they stand on the line. The beacon's notes (where the map centres, the ISS
//     path hint and its button, the Doppler state) are behind `Edit ▴` at every width class: they are paragraphs, not
//     a line's parts. Opened, they are a row of the dock above the beacon line, in the flow: opening them moves no
//     control over Stop TX, and the strip's fold handles the room.
import { useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { useFrameInfo } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import './aprsDock.css'

/** Whether the beacon's fields stand on the line (lg and wider) or behind `Edit ▴` (md and narrower). Pure. */
export const aprsFieldsInline = (tier: BoardTier | null): boolean => tier != null && !['xs', 'sm', 'md'].includes(tier)
/** Whether the two lines share one row (xl and wider). Pure. */
export const aprsDockOneRow = (tier: BoardTier | null): boolean => tier != null && !['xs', 'sm', 'md', 'lg'].includes(tier)

interface Props {
  /** The message line's parts: its title, To, Text, the count. */
  message: ReactNode
  /** Send message, at the message line's right end. */
  messageSend: ReactNode
  /** The beacon line's title. */
  beaconTitle: ReactNode
  /** The beacon's fields (Lat, Lon, Symbol, Comment, Path and its picker, the Doppler switch). */
  beaconFields: ReactNode
  /** The beacon as text, where its fields are folded. */
  beaconSummary: ReactNode
  /** The beacon's notes (paragraphs), behind `Edit ▴`. */
  beaconNotes: ReactNode
  /** Send beacon and the last send's status, at the beacon line's right end. */
  beaconSend: ReactNode
}

export function AprsDock({ message, messageSend, beaconTitle, beaconFields, beaconSummary, beaconNotes, beaconSend }: Props) {
  const { tier } = useFrameInfo()
  const inline = aprsFieldsInline(tier)
  const [editOpen, setEditOpen] = useState(false)
  return (
    <section className="cockpit-txdock aprs-dock" data-dock="aprs" data-one-row={aprsDockOneRow(tier) ? 'on' : undefined} aria-label={t('aprs.dock.aria')}>
      {editOpen && (
        <div className="aprs-dock-edit">
          {!inline && <div className="aprs-dock-fields">{beaconFields}</div>}
          {beaconNotes}
        </div>
      )}
      <div className="aprs-dock-line aprs-dock-message">
        {message}
        <span className="aprs-dock-spring" />
        {messageSend}
      </div>
      <div className="cockpit-txdock-keep aprs-dock-line aprs-dock-beacon">
        {beaconTitle}
        {inline ? <div className="aprs-dock-fields">{beaconFields}</div> : <span className="aprs-dock-summary mono">{beaconSummary}</span>}
        <span className="aprs-dock-spring" />
        <button
          type="button"
          className={`np-chip aprs-dock-editbtn${editOpen ? ' on' : ''}`}
          aria-expanded={editOpen}
          onClick={() => setEditOpen((o) => !o)}
          title={editOpen ? t('aprs.dock.edit.close') : t('aprs.dock.edit.title')}
        >
          {t('aprs.dock.edit.label')}
        </button>
        {beaconSend}
      </div>
    </section>
  )
}
