// THE CONTEST PICK LIST'S ORDER, GROUPS AND SEARCH — one rule for every surface that lists the contests
// to choose from (the contest setup's pick step is the first), so two lists cannot drift apart.
//
// WHAT IT GUARANTEES
//   · THE ORDER IS BY DATE, FROM THE LOADED RULES DATA. Each shipped contest sorts by the start of its
//     running-or-next window; one that starts within seven days (`SOON_SECS`), or is running, is in
//     "Running now or this week", the rest in "Later". A contest with no window known sorts last, in the
//     shipped order — so with no dates at all the list is the shipped list, all of it "Later".
//   · THE OPERATOR'S OWN CONTESTS ARE THEIR OWN GROUP, in the order the station lists them, whatever
//     their dates.
//   · SEARCH NARROWS, IT NEVER REORDERS. A row stays when every word typed is found, case and accent
//     blind, in its name, short name, badge or id. Nothing typed keeps every row.
//
// Pure: no React, no clock of its own (`now` is handed in), no network.
import { t } from '../i18n'
import type { ContestWindow, CustomContest } from '../api'
import { SOON_SECS } from '../components/ContestSoon'

export type ContestPickRow = {
  id: string
  /** The sponsor's own name, or the operator's for their own: never translated. */
  name: string
  /** Its running-or-next window, where the rules data has one. */
  window?: ContestWindow
  /** Set on one of the operator's own contests. */
  own?: CustomContest
  /** The Nexus this contest needs, when this build is older: shown greyed and not picked. */
  needsBuild?: string | null
}
export type ContestPickGroup = { key: 'soon' | 'later' | 'yours'; label: string; rows: ContestPickRow[] }

/** Lower case, accents dropped: "Fête" is found by "fete". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The three groups, always in this order; a group may hold no rows. `exclude` leaves contests out by
 *  id (a host that offers them another way). */
export function groupContests(
  contests: readonly { id: string; name: string; short?: string; badge?: string; needsBuild?: string | null }[],
  own: readonly CustomContest[],
  windows: readonly ContestWindow[] | null,
  now: number,
  query = '',
  exclude: readonly string[] = [],
): ContestPickGroup[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const matches = (...fields: (string | undefined)[]) => {
    const hay = fold(fields.filter(Boolean).join(' '))
    return words.every((w) => hay.includes(w))
  }
  const windowOf = (id: string) => windows?.find((w) => w.id === id)
  const isSoon = (id: string) => {
    const w = windowOf(id)
    return !!w && w.startUnix - now <= SOON_SECS
  }
  const soonFirst = contests
    .filter((c) => !exclude.includes(c.id))
    .sort((a, b) => (windowOf(a.id)?.startUnix ?? Infinity) - (windowOf(b.id)?.startUnix ?? Infinity))
    .filter((c) => matches(c.name, c.short, c.badge, c.id))
  const row = (c: { id: string; name: string; needsBuild?: string | null }): ContestPickRow => ({
    id: c.id,
    name: c.name,
    window: windowOf(c.id),
    ...(c.needsBuild ? { needsBuild: c.needsBuild } : {}),
  })
  return [
    { key: 'soon', label: t('contestSetup.pick.soon'), rows: soonFirst.filter((c) => isSoon(c.id)).map(row) },
    { key: 'later', label: t('contestSetup.pick.later'), rows: soonFirst.filter((c) => !isSoon(c.id)).map(row) },
    {
      key: 'yours',
      label: t('customContest.pick.yours'),
      rows: own
        .filter((c) => !exclude.includes(c.def.id) && matches(c.def.name, c.def.short, c.def.id))
        .map((c) => ({ id: c.def.id, name: c.def.name, window: windowOf(c.def.id), own: c })),
    },
  ]
}
