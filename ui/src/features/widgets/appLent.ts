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
// rather than drawing its panes over a made-up station. A test host lends fixtures.
//
// WHO LENDS. Every window that hosts a board: App stages its box source during its render
// (`stageAppWidgetData`, one call where it builds the object), and a pop-out window that draws a board
// stages its own. The lend is one of the self-fed slices (features/selfFed/sliceStore), so it follows that
// store's rules: staged during the host's render, readers that sat the render out told at commit, cleared
// when the host goes.
//
// THE SAME OBJECT WHILE NOTHING IN IT CHANGED. App builds its box source afresh on every render, and it
// renders on every 300 ms snapshot poll. A staged object that is equal in value to the one already lent
// (the slice store's own comparison, keepAliveProps `quietlyEqual`: handlers, maps and sets by identity) is
// dropped and the lent one kept, so a reader holds one object for as long as nothing in it changed, what it
// memoises on the lend stays, and no reader is woken by a poll that changed nothing. The fields that
// comparison passes over (the per-poll meter fields, keepAliveProps `LIVE_FIELDS`) are the snapshot's own;
// none of them is a field of the box source at any depth, so a kept lend is never a stale one.
import { quietlyEqual } from '../../keepAliveProps'
import { sliceStore } from '../selfFed/sliceStore'
import type { BoxSource } from '../../components/panes/CockpitBox'

/** What App lends a widget, field by field the debt that moving the panes off App pays off. */
export type AppLentWidgetData = Omit<BoxSource, 'rail'>

const lent = sliceStore<AppLentWidgetData>()

/** The host, during its render, where it builds what it lends (null: nothing). An object equal in value to
 *  the one lent now is not taken: the lent one stays (see the header). */
export function stageAppWidgetData(data: AppLentWidgetData | null): void {
  const now = lent.get()
  if (data != null && now !== undefined && quietlyEqual(now, data)) return
  lent.stage(data ?? undefined)
}

/** Outside a render (a test host, a probe page): lend it, or withdraw it with null, readers told at once. */
export function lendAppWidgetData(data: AppLentWidgetData | null): void {
  lent.publish(data ?? undefined)
}

/** What is lent now, or null. */
export function appLentWidgetData(): AppLentWidgetData | null {
  return lent.get() ?? null
}

/** What is lent, re-rendering when the lend changes in value. */
export function useAppLentWidgetData(): AppLentWidgetData | null {
  return lent.use() ?? null
}
