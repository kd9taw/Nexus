// THE AREAS — the navigation model of the shell: the areas in the global bar, each with the sections
// its second row lists. Data and helpers with no React in them, the registry's pattern, so every rule
// here is unit-tested without drawing anything.
//
// What this module guarantees:
//   · EVERY SECTION HAS EXACTLY ONE AREA. The list names every `View` the feature registry knows once
//     (areas.test.ts holds it to the registry, both ways the list can stand), so a section added to the
//     registry is a red test until it is given an area: nothing can exist with no way to reach it.
//   · SATELLITES IS AN AREA OF ITS OWN ONCE A SATELLITE IS SET UP, AND UNDER HUNT UNTIL THEN. "Set up"
//     is a satellite THE OPERATOR starred (features/satSeed `satSetUpByOperator`; the app
//     has no satellite-radio setting to read, the rig is routed per pick). The stars the Satellites
//     screen sets by itself the first time it is opened are its suggestion and do not count, and
//     clearing one of them is turning a suggestion down, not setting satellites up. A station that never
//     opened Satellites keeps the shipped eight areas and finds Satellites where it was, in Hunt's row
//     and list, so the screen that sets it up is always one press away. The first star gives it its own
//     place in the bar, after Hunt. IT NEVER GOES BACK WHILE THE WINDOW IS OPEN: clearing the last star
//     does not move the bar under the operator; the next window reads the stars afresh.
//   · NOTHING IS LOST TO A SAVED ORDER. An order names what the operator dragged; anything it does not
//     name (a section or an area added in a later build) keeps its shipped place after the named ones,
//     an id that no longer exists is dropped, and a repeated id counts once (`orderNav`'s rules).
//   · THE OLD RAIL ORDER MIGRATES. A window that has only the rail's saved order (one flat list of
//     section ids) reads it as: each area's sections in that relative order, and the areas in the
//     order their first section stood in the rail, after Operate (which the rail pinned first). The
//     old value is read, never rewritten or removed.
//   · AN AREA REOPENS WHERE IT WAS LEFT: `sectionToOpen` answers the area's remembered section while
//     that section is still switched on, else the area's home section, else its first that is on.
import { orderNav } from '../navOrder'
import type { View } from '../features/registry'
import { satSetUpByOperator } from '../features/satSeed'
import { t, type MessageKey } from '../i18n'

export type AreaId = 'operate' | 'conditions' | 'hunt' | 'satellites' | 'log' | 'events' | 'station' | 'networks' | 'settings'

export interface AreaDef {
  id: AreaId
  /** The area's word in the bar. */
  labelKey: MessageKey
  /** Its sections, in the shipped order. */
  sections: readonly View[]
  /** The section the area opens on before it has been visited (else the first one switched on). */
  home?: View
  /** The area draws no second row: its one screen carries its own row there. */
  noRow?: boolean
  /** While none of its sections is switched on, the area stays in the bar, greyed in its place and
   *  saying its screens come later, rather than leaving the bar. */
  holdsPlace?: boolean
}

/** The areas, in the shipped order, for a station with no satellite set up. Operate's order is the
 *  operator's long-standing one: the two voice-and-key cockpits, then the digital modes. */
const SHIPPED: readonly AreaDef[] = [
  {
    id: 'operate',
    labelKey: 'frame.area.operate',
    sections: ['phone', 'cw', 'operate', 'chat', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8'],
    home: 'operate',
  },
  { id: 'conditions', labelKey: 'nav.connect.label', sections: ['connect'], noRow: true },
  { id: 'hunt', labelKey: 'frame.area.hunt', sections: ['needed', 'spots', 'dxped', 'sats'] },
  { id: 'log', labelKey: 'frame.area.log', sections: ['logbook', 'awards', 'stats'] },
  { id: 'events', labelKey: 'frame.area.events', sections: ['fieldDay', 'pota', 'calendar'] },
  { id: 'station', labelKey: 'frame.area.station', sections: ['memories', 'program', 'card'] },
  // Mail (Winlink over the internet) is its first screen and ships off, so a station that has not turned
  // it on sees the reserved place it always saw; the rest of its screens arrive with the Networks feature.
  { id: 'networks', labelKey: 'frame.area.networks', sections: ['mail'], holdsPlace: true },
  { id: 'settings', labelKey: 'nav.settings.label', sections: ['settings'] },
]

/** Satellites as an area: its one screen, under the section's own word. */
const SATELLITES: AreaDef = { id: 'satellites', labelKey: 'nav.sats.label', sections: ['sats'] }

/** The same list with Satellites taken out of Hunt and standing after it. */
const WITH_SATELLITES: readonly AreaDef[] = SHIPPED.flatMap((a) =>
  a.id === 'hunt' ? [{ ...a, sections: a.sections.filter((v) => v !== 'sats') }, SATELLITES] : [a],
)

/** The areas, for a station with (`true`) or without a satellite set up. */
export function areasFor(satellitesOwn: boolean): readonly AreaDef[] {
  return satellitesOwn ? WITH_SATELLITES : SHIPPED
}

// Whether Satellites stands as its own area in this window: read from the stars on first use, and only
// ever turned on after that (see the header).
let satellitesOwn: boolean | null = null
const starred = () => satSetUpByOperator()

/** Whether Satellites is an area of its own in this window. */
export function satellitesOwnArea(): boolean {
  return (satellitesOwn ??= starred())
}

/** Read the stars again (the shell calls this when one changes). True when Satellites has just become
 *  an area of its own, so what was read from the old list must be read again. */
export function syncSatellitesArea(): boolean {
  if (satellitesOwn === true) return false
  satellitesOwn = starred()
  return satellitesOwn
}

/** A new window: the stars are read again on next use. For tests, and for nothing else. */
export function resetSatellitesArea(): void {
  satellitesOwn = null
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(resetSatellitesArea)

/** The areas of this window, in the shipped order. */
export function areas(): readonly AreaDef[] {
  return areasFor(satellitesOwnArea())
}

/** Every area id there can be, in the shipped order with Satellites in it. */
const EVERY_AREA_ID: readonly AreaId[] = WITH_SATELLITES.map((a) => a.id)

/** An area's word, read when it is drawn (a constant would freeze the first language loaded). */
export function areaLabel(area: AreaDef): string {
  return t(area.labelKey)
}

/** An area by its id. Satellites answers as its own area even while the bar does not draw it. */
export function areaById(id: AreaId): AreaDef {
  return areas().find((a) => a.id === id) ?? WITH_SATELLITES.find((a) => a.id === id)!
}

/** The area a section belongs to in this window. */
export function areaOf(view: View): AreaId {
  const list = areas()
  return (list.find((a) => a.sections.includes(view)) ?? list[0]).id
}

/** What the operator dragged: the areas' order, and each area's sections' order. Either may name only
 *  some ids, or none. */
export interface ShellOrder {
  areas: string[]
  sections: Partial<Record<AreaId, string[]>>
}

export const NO_ORDER: ShellOrder = { areas: [], sections: {} }

/** Whether anything is reordered (so "Reset order" has something to do). */
export function isCustomOrder(o: ShellOrder): boolean {
  return o.areas.length > 0 || Object.values(o.sections).some((s) => (s?.length ?? 0) > 0)
}

/** The areas in the operator's order. */
export function orderedAreas(o: ShellOrder): AreaDef[] {
  return orderNav(areas().map((a) => a.id), o.areas).map((id) => areaById(id as AreaId))
}

/** One area's sections in the operator's order. */
export function orderedSections(area: AreaDef, o: ShellOrder): View[] {
  return orderNav([...area.sections], o.sections[area.id] ?? []) as View[]
}

const AREA_TAG = 'area:'

/** What is stored: ONE flat list, under the key the old rail's order had. Areas are written as
 *  `area:<id>` entries, sections as their ids, each area's in its order. The old rail's value is the
 *  same list without area entries, so it reads here with no conversion (see the header for how its
 *  areas are ordered); and a build that still has the rail reads this list as its own, skipping the
 *  entries it does not know. */
export function encodeOrder(o: ShellOrder): string[] {
  return [...o.areas.map((a) => AREA_TAG + a), ...EVERY_AREA_ID.flatMap((id) => o.sections[id] ?? [])]
}

/** The stored list as an order, read against this window's areas: a section is ordered within the area
 *  it stands in now (an order saved while Satellites was under Hunt keeps the other three's order).
 *  Unknown ids are dropped and a repeated id counts once. */
export function decodeOrder(stored: readonly string[]): ShellOrder {
  if (stored.length === 0) return NO_ORDER
  const here = areasFor(satellitesOwnArea())
  const sections: Partial<Record<AreaId, string[]>> = {}
  const named: AreaId[] = []
  // The areas in the order their first section stands, for a list with no area entries: the rail's.
  const met: AreaId[] = []
  for (const entry of stored) {
    if (entry.startsWith(AREA_TAG)) {
      const id = entry.slice(AREA_TAG.length) as AreaId
      if (EVERY_AREA_ID.includes(id) && !named.includes(id)) named.push(id)
      continue
    }
    const area = here.find((x) => (x.sections as readonly string[]).includes(entry))
    if (!area) continue
    if (!met.includes(area.id)) met.push(area.id)
    const list = (sections[area.id] ??= [])
    if (!list.includes(entry)) list.push(entry)
  }
  // The rail pinned its operating group first, so its order says nothing about Operate: it stays first.
  const areas = named.length > 0 ? named : met.length > 0 ? (['operate', ...met.filter((x) => x !== 'operate')] as AreaId[]) : []
  return { areas, sections }
}

/** The section each area was last on, by area id. */
export type LastSections = Partial<Record<AreaId, string>>

/** The section an area opens on: where it was left while that section is still on, else its home, else
 *  its first section that is on. Null when none of its sections is on (the area has nowhere to go). */
export function sectionToOpen(area: AreaDef, o: ShellOrder, last: LastSections, isOn: (v: View) => boolean): View | null {
  const on = orderedSections(area, o).filter(isOn)
  const remembered = last[area.id]
  if (remembered && (on as string[]).includes(remembered)) return remembered as View
  if (area.home && on.includes(area.home)) return area.home
  return on[0] ?? null
}

/** `ids` with `id` moved to just before `beforeId` (the drop target), as `moveNav` moves it. Named here
 *  so the bar's two drags (areas, and sections within an area) share one rule with the old rail. */
export { moveNav as moveInOrder } from '../navOrder'
