// WHOSE CALL IS THE CONTACT the maps follow (features/mapStation): the station being worked on the screen that is ON
// THE AIR, as the station reports it. Several screens stay mounted behind the one in front and keep the call they were
// left with, so the call is always asked of the section on the air and never of whichever strip still holds one.
//
//   · FT and Tempo: the sequence's station, in a contest the contest sequence's (then `qso` is empty).
//   · JS8, Phone, CW, RTTY, PSK, JTTY: the call in that screen's own log strip. PSK and JTTY are one section, told
//     apart by the mode the station names (`keyboardMode`).
//   · APRS tunes the radio without entering a section, so while it holds the radio in FM the section it came from is
//     not on the air. SSTV sends in the Phone section, whose strip is gone by then. Neither has a contact.
//   · A call typed on the Contest screen, in the contest logger window or on Satellites leads while it stands there:
//     those are typed in whatever section the radio is.
//
// Read only: nothing here selects, tunes or sends.
import type { AppSnapshot } from '../types'
import type { DashRailSection } from './dashRail'
import { seatOf, type StationSeat } from './mapStation'

/** Where a call is typed: a cockpit's log strip, or one of the entries outside the cockpits. */
export type EntrySource = DashRailSection | 'jtty' | 'contest' | 'logger' | 'sats'

/** The contact on the air, or null for nobody. `screen` is the mode screen last in front (App's `lastModeScreenRef`). */
export function contactOnAir(snap: AppSnapshot | null, entry: Partial<Record<EntrySource, string>>, screen: string | null): StationSeat | null {
  const typed = entry.contest || entry.logger || entry.sats
  if (typed || !snap) return seatOf(typed)
  if (screen === 'aprs' && snap.radio.sideband === 'FM') return null
  const section = snap.radio.operatingMode ?? 'digital'
  if (section === 'digital') {
    if (snap.link.tier === 'JS8') return seatOf(entry.js8)
    return seatOf(snap.qso?.dxcall, snap.qso?.dxgrid) ?? seatOf(snap.fieldDay?.dxcall)
  }
  if (section === 'keyboard') return seatOf(snap.radio.keyboardMode === 'JTTY' ? entry.jtty : entry.psk)
  return seatOf(entry[section as DashRailSection])
}
