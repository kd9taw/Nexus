// ⚠️ THE APP-LENT ADAPTER — DEBT, NAMED. The one place a widget still reads data that only `App` has.
//
// A widget renders with no props from App (its props are its id and its instance, nothing else). But the
// panes it draws still read slices of App's state through their pane context: the station's grid and
// power, the decoded stations, the propagation snapshot, the need tags, the amplifier, the boards' wiring
// and so on. Until those slices have stores of their own (moving the panes off App, a later step of the
// redesign), App LENDS them here, and a widget reads them from here. Every field of `AppLentWidgetData`
// is one piece of that debt, and the type is the cockpit boxes' own lent source (components/panes/
// CockpitBox `BoxSource`, without the rail link a board does not have), so this adds no second
// description of what App lends: a field App starts lending the boxes is lent here too.
//
// PAID OFF SO FAR: the Spots, POTA/SOTA and Needed boards (the feeds) are self-fed (features/selfFed/feeds),
// so they are no longer fields here; the rest moves the same way, one family at a time.
//
// NOTHING IS SHIMMED. With nothing lent, `useAppLentWidgetData` answers null and a widget draws nothing,
// rather than drawing its panes over a made-up station. A test host lends fixtures; the app will lend its
// state once a board is on screen. Nothing in today's UI lends or reads this yet.
//
// CUT-OVER HOST WORK, not done here: the host must lend a MEMOISED object — the same object for as long
// as nothing in it changed. Readers re-render on every lend of a new object (identity is the change
// signal, as useSyncExternalStore reads it), so a host that builds a fresh object on each of App's 300 ms
// snapshot renders re-renders every widget on screen every time.
//
// The codebase's store pattern (module state + listeners + useSyncExternalStore): one per window.
import { useSyncExternalStore } from 'react'
import type { BoxSource } from '../../components/panes/CockpitBox'

/** What App lends a widget, field by field the debt that moving the panes off App pays off. */
export type AppLentWidgetData = Omit<BoxSource, 'rail'>

let lent: AppLentWidgetData | null = null
const listeners = new Set<() => void>()

/** Lend the widgets App's slices (a test host lends fixtures), or withdraw them with null. */
export function lendAppWidgetData(data: AppLentWidgetData | null): void {
  if (data === lent) return
  lent = data
  for (const l of [...listeners]) l()
}

/** What is lent now, or null. */
export function appLentWidgetData(): AppLentWidgetData | null {
  return lent
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** What is lent, re-rendering when it is lent again. */
export function useAppLentWidgetData(): AppLentWidgetData | null {
  return useSyncExternalStore(subscribe, appLentWidgetData)
}
