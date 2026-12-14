// ---------------------------------------------------------------------------
// ⭐ THE CONTESTS THE STATION'S RULES OFFER, AS THE SCREEN KNOWS THEM — the list (`list_contests`)
// and the value lists their exchanges draw on (`contest_domains`), read at launch and again whenever
// the station puts a newer rules file in use (`fd-rules-changed`), and held for every surface that
// names a contest, offers one, or checks an exchange value while it is typed.
//
// The rules file is the source: each ruleset's `meta` block carries the sponsor's names, the badge,
// where the log goes and the off-time rule, and the station reads the club-sync and power-sent
// answers off each ruleset with the engine's own functions (`crates/tempo-app/src/contest_table.rs`).
// So a contest that arrives as a rules-file row in the existing vocabulary is on the picker, in the
// setup and on the Contest screen with no release. Nothing here decides a rule, and there is no
// hand-written list of contests anywhere in the screen any more.
//
// ⚠️ THE KEYSTROKE VERDICT COSTS NO CALL. The value lists are read once, here, and every check
// while typing reads this module's copy. A station that cannot answer (an older one, a host with no
// bridge) leaves the last answer in place: a contest shown by its id, and a box that checks nothing
// but "required", is the worst that follows — never a wrong verdict.
// ---------------------------------------------------------------------------
import { useSyncExternalStore } from 'react'
import { listContests, contestDomainLists, type ContestEntry, type ContestDomainList } from '../api'

export type { ContestEntry, ContestDomainList }

let contests: readonly ContestEntry[] = []
let domains: ReadonlyMap<string, ContestDomainList> = new Map()
const subscribers = new Set<() => void>()

/** Every contest the station's rules offer, in the rules file's order, as last read. */
export function contestEntries(): readonly ContestEntry[] {
  return contests
}
/** One offered contest by its rules-file id, as last read; `undefined` for an id the rules do not
 *  carry (and for an operator's own contest, which `customContests` holds). */
export function contestEntry(id: string | undefined): ContestEntry | undefined {
  const key = id?.trim()
  return key ? contests.find((c) => c.id === key) : undefined
}
/** A value list by its domain id, as last read. */
export function contestDomainList(id: string | undefined): ContestDomainList | undefined {
  return id ? domains.get(id) : undefined
}
/** Replace what is remembered (a read's answer) and tell every surface showing it. */
export function setContestTable(next: readonly ContestEntry[], lists: readonly ContestDomainList[]): void {
  contests = next
  domains = new Map(lists.map((d) => [d.id, d]))
  for (const notify of subscribers) notify()
}
/** Read the station's contests and value lists again. Either read failing keeps its last answer. */
export async function reloadContestTable(): Promise<readonly ContestEntry[]> {
  const [list, lists] = await Promise.all([
    listContests().catch(() => null),
    contestDomainLists().catch(() => null),
  ])
  setContestTable(Array.isArray(list) ? list : contests, Array.isArray(lists) ? lists : [...domains.values()])
  return contests
}
/** What the station tells every window when a rules file was put in use while it runs (the signed
 *  check's live install): the contests, their names and their value lists may all have changed. */
export const FD_RULES_CHANGED_EVENT = 'fd-rules-changed'

/** Read the table again each time the station puts a newer rules file in use, so a contest the file
 *  adds is on the picker and a corrected name or list is shown, with no restart. `listen` is the
 *  event bridge's, handed in by the app's entry (this module is on a panel's graph, so it never
 *  reads the window's backend object itself); without one (a plain browser preview, the Remote
 *  page) the launch read stands. */
export function followContestTableChanges(
  listen: ((event: string, handler: () => void) => Promise<() => void>) | undefined,
): void {
  if (!listen) return
  void listen(FD_RULES_CHANGED_EVENT, () => {
    void reloadContestTable()
  }).catch(() => {
    /* a listener that fails to register must not take the app down */
  })
}
/** ⭐ THE TEST SUITE'S STATION. `test-setup.ts` hands every test file the station's own answer for
 *  the bundled rules (`__fixtures__/contest-table.json`, written by the Rust test that holds it to
 *  `list_contests`), and every test starts from it again. Announced on the global rather than
 *  imported by the setup, so a test file's `vi.mock('../api')` still applies to this module. */
const testTable = (globalThis as { __nexusContestTable?: { contests: ContestEntry[]; domains: ContestDomainList[] } })
  .__nexusContestTable
if (testTable) {
  const reset = () => setContestTable(testTable.contests, testTable.domains)
  reset()
  ;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(reset)
}

function subscribe(notify: () => void): () => void {
  subscribers.add(notify)
  return () => subscribers.delete(notify)
}
/** The offered contests, re-rendering when they change. */
export function useContestEntries(): readonly ContestEntry[] {
  return useSyncExternalStore(subscribe, contestEntries, contestEntries)
}
