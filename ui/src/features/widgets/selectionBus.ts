// THE WIDGETS' SELECTION BUS — the selected station and the selected band that every widget in a window
// reads and sets, so a click on a station in one widget fills the Selection widget beside it, and a band
// tile's click highlights that band in each widget that draws bands. The codebase's store pattern (module
// state + listeners + useSyncExternalStore, as features/popupCorner): one bus per window, not stored —
// a selection is what the operator is looking at now, and a restart starts with none.
//
// ⛔ THE WIDGETS' OWN SELECTION, NEVER THE APP'S. The station a cockpit works (the one a CW macro's `!`
// sends, App's active peer) is not on this bus and nothing here writes it: a click in a widget only
// changes what the widgets show, exactly the rule the dashboard rail and the cockpit boxes keep today
// (components/DashRail, components/panes/BoxBody). Selecting a band moves no rig either; it is a
// highlight.
//
// The station is the call as the widget gave it (the panes match calls exactly, as Connect does); the
// band toggles, as Connect's band focus does: selecting the selected band again clears it.
import { useSyncExternalStore } from 'react'

export interface WidgetSelection {
  readonly station: string | null
  readonly band: string | null
}

const NONE: WidgetSelection = Object.freeze({ station: null, band: null })

let current: WidgetSelection = NONE
const listeners = new Set<() => void>()

function set(next: WidgetSelection): void {
  if (next.station === current.station && next.band === current.band) return
  current = next
  for (const l of [...listeners]) l()
}

/** The selection now (stable between changes). */
export function widgetSelection(): WidgetSelection {
  return current
}

/** Select a station, or clear it with null. */
export function selectStation(call: string | null): void {
  set({ ...current, station: call })
}

/** Select a band, or clear it with null. */
export function selectBand(band: string | null): void {
  set({ ...current, band })
}

/** A band tile's click: select the band, or clear it when it is already selected. */
export function toggleBand(band: string): void {
  set({ ...current, band: current.band === band ? null : band })
}

/** Clear both (a board switch, a test). */
export function clearWidgetSelection(): void {
  set(NONE)
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** The selection, re-rendering when it changes. */
export function useWidgetSelection(): WidgetSelection {
  return useSyncExternalStore(subscribe, widgetSelection)
}
