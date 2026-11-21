// THE AREAS — the navigation model of the shell: eight areas in the global bar, each with the sections
// its second row lists. Pure data and pure helpers (no React, no window), the registry's pattern, so
// every rule here is unit-tested in node.
//
// What this module guarantees:
//   · EVERY SECTION HAS EXACTLY ONE AREA. `AREAS` lists every `View` the feature registry knows once
//     (areas.test.ts holds it to the registry), so a section added to the registry is a red test until
//     it is given an area: nothing can exist with no way to reach it.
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
import { t, type MessageKey } from '../i18n'

export type AreaId = 'operate' | 'conditions' | 'hunt' | 'log' | 'events' | 'station' | 'networks' | 'settings'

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
}

/** The eight areas, in the shipped order. Operate's order is the operator's long-standing one: the two
 *  voice-and-key cockpits, then the digital modes. */
export const AREAS: readonly AreaDef[] = [
  {
    id: 'operate',
    labelKey: 'frame.area.operate',
    sections: ['phone', 'cw', 'operate', 'chat', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8'],
    home: 'operate',
  },
  { id: 'conditions', labelKey: 'nav.connect.label', sections: ['connect'], noRow: true },
  { id: 'hunt', labelKey: 'frame.area.hunt', sections: ['needed', 'spots', 'dxped', 'sats'] },
  { id: 'log', labelKey: 'frame.area.log', sections: ['logbook', 'awards', 'stats'] },
  { id: 'events', labelKey: 'frame.area.events', sections: ['fieldDay', 'pota'] },
  { id: 'station', labelKey: 'frame.area.station', sections: ['memories', 'program'] },
  // Reserved: the area and its place in the bar exist; its screens arrive with the Networks feature.
  { id: 'networks', labelKey: 'frame.area.networks', sections: [] },
  { id: 'settings', labelKey: 'nav.settings.label', sections: ['settings'] },
]

const AREA_IDS: readonly AreaId[] = AREAS.map((a) => a.id)

/** An area's word, read when it is drawn (a constant would freeze the first language loaded). */
export function areaLabel(area: AreaDef): string {
  return t(area.labelKey)
}

export function areaById(id: AreaId): AreaDef {
  return AREAS.find((a) => a.id === id)!
}

/** The area a section belongs to. */
export function areaOf(view: View): AreaId {
  return (AREAS.find((a) => a.sections.includes(view)) ?? AREAS[0]).id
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
  return orderNav([...AREA_IDS], o.areas).map((id) => areaById(id as AreaId))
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
  return [...o.areas.map((a) => AREA_TAG + a), ...AREA_IDS.flatMap((id) => o.sections[id] ?? [])]
}

/** The stored list as an order. Unknown ids are dropped and a repeated id counts once. */
export function decodeOrder(stored: readonly string[]): ShellOrder {
  if (stored.length === 0) return NO_ORDER
  const sections: Partial<Record<AreaId, string[]>> = {}
  const named: AreaId[] = []
  // The areas in the order their first section stands, for a list with no area entries: the rail's.
  const met: AreaId[] = []
  for (const entry of stored) {
    if (entry.startsWith(AREA_TAG)) {
      const id = entry.slice(AREA_TAG.length) as AreaId
      if (AREA_IDS.includes(id) && !named.includes(id)) named.push(id)
      continue
    }
    const area = AREAS.find((x) => (x.sections as readonly string[]).includes(entry))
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
