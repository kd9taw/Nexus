// The station's answers for the contests its rules offer and their value lists — what a probe page's
// bridge answers `list_contests` and `contest_domains` with: the station's own answer for the bundled
// rules file (`features/__fixtures__/contest-table.json`, held to `list_contests` by a Rust test).
import table from '../features/__fixtures__/contest-table.json'

export const contestTableAnswers: Record<string, () => unknown> = {
  list_contests: () => table.contests,
  contest_domains: () => table.domains,
}
