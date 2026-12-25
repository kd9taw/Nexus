// THE CENSUS LEDGER AND THE CONTRACT THE SHARDS ENFORCE: ui/census/ledger.json records every control
// the redesign moved, renamed, merged, folded behind a click or removed, and `compareCensus` holds the
// UI to the manifest through it. No App import, so the ledger's checks run without rendering anything.
//
// The contract, per census shard:
//   · Every manifest entry is in the UI with a count at least its manifest count, OR a ledger row maps
//     it, and the row's `to` entries are in the UI with the counts mapped onto them. Counts are kept on
//     both paths: a row of chips that lost one chip fails, whether the row stayed or moved.
//   · A manifest entry neither in the UI nor mapped is MISSING: a control the operator has lost. Put it
//     back, or add a ledger row. Regenerating the manifest does not hide it: `npm run census` refuses to
//     drop it and leaves the manifest unchanged.
//   · Every job the shard runs has entries in the manifest: a job with none was cut from the manifest
//     (a partial regeneration), and every control it shows would otherwise pass as NEW.
//   · A control in the UI that the manifest does not list, and that no row points at, is NEW: allowed,
//     reported on every run, and written into the manifest by the next `npm run census`.
//   · Every agreed removal, merge and rename is listed on every run, so none is forgotten.
//
// HOW TO ADD A ROW (the shell builder's workflow). When a census shard fails with MISSING or COUNT SHORT
// because you moved a control on purpose, copy the failing entry's five fields (section, state, role,
// name, shortcut, exactly as the manifest line has them, without its count) into `from`, pick a kind,
// put where it went in `to`, and say why in `note`:
//
//   {
//     "from": { "section": "operate", "state": "capable", "role": "button", "name": "Auto", "shortcut": "" },
//     "kind": "moved",
//     "to": [{ "section": "operate", "state": "capable", "role": "button", "name": "Auto", "shortcut": "" }],
//     "note": "FT period buttons moved from the top bar into the FT strip under the scope."
//   }
//
// `shortcut` may be left out when it is empty. Every `to` entry names a key as the census reads it in
// the new UI (run the shard: the NEW list prints them) and all of a row's `to` entries belong to one
// census job (one section in one fixture). The kinds, and what the ledger checks of each:
//   · moved — the same control somewhere else: role, name and shortcut unchanged, only the section or
//     state differs. The `to` entries together must hold at least the `from` entry's count, on top of
//     anything else the manifest or another row needs of them. Where one of several controls under one
//     key stayed and the others went, `to` lists the key itself beside where they went.
//   · folded — the same control, now behind a click (a menu, a disclosure, a fold): role, name and
//     shortcut unchanged, and `to`'s state is deeper than `from`'s (more ` › ` steps). Counted like moved.
//   · renamed — the same control under a new name, role or shortcut (the only kind that may change
//     them, and it must change at least one). Counted like moved.
//   · merged — several controls became one: one row per old control, at least two rows pointing at the
//     same `to`, which is a new key (merging into a control that keeps its own key is the removal of
//     the absorbed one). The `to` must hold at least the largest count merged into it. A merge loses
//     controls, so like a removal it needs the maintainer's yes in `approved`.
//   · removed — the control is gone. `to` is null, and the row carries `approved`. A removal is of the
//     whole entry: if the control is still on screen with a lower count, the run fails (a partial loss
//     is its own decision, not this one).
// `approved` records the maintainer's yes and never stands in for one:
//     "approved": { "by": "maintainer", "on": "2026-11-19", "where": "the shell review, in session" }
// `by` is always the word "maintainer" (the ledger is committed: no personal names), `on` is the date
// of the yes (YYYY-MM-DD, never later than today), `where` says in words where it was given.
// The ledger is checked when it is read: an unknown kind, a kind's change it does not allow, a missing
// or malformed `approved`, a merge with one source, a row whose `from` is not in the manifest (stale:
// the manifest no longer lists that control, or the key was mistyped), two rows with the same `from`, a
// `to` that is another row's `from`, or a `to` outside the census's jobs fails every shard and the manifest's own test.
//
// The manifest keeps mapped entries: `npm run census` writes every entry a row maps (and every entry a
// row points at) exactly as it was, so a row's `from` never goes stale by regenerating. A change in how
// the census itself reads the UI (its normalising, its walk) is regenerated with
// NEXUS_CENSUS_REBASE=drops:<n>: the same check runs and still keeps every mapped entry, but the
// entries the new reading no longer finds are dropped instead of refused, each printed, and the run is
// refused unless <n> is exactly how many it drops or lowers. A row the new reading strands (its target
// now reads differently) still fails: re-key it in the same commit, never drop it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { allJobs, entryKey, fixtureOf, type Entry } from './census.plan'

export const LEDGER_PATH = resolve(process.cwd(), 'census/ledger.json')

export const KINDS = ['moved', 'renamed', 'merged', 'folded', 'removed'] as const
export type Kind = (typeof KINDS)[number]
/** A manifest entry's identity: the fields `entryKey` joins. */
export type Key = Omit<Entry, 'count'>
/** The maintainer's recorded yes to a removal or a merge. */
export interface Approval {
  by: 'maintainer'
  /** YYYY-MM-DD */
  on: string
  /** Where the yes was given, in words. */
  where: string
}
export interface Row {
  from: Key
  kind: Kind
  /** Where it went; null for a removal. */
  to: Key[] | null
  note: string
  /** For a removal or a merge: the maintainer's recorded yes. */
  approved?: Approval
}

const KEY_FIELDS = ['section', 'state', 'role', 'name'] as const
const jobOf = (k: Key) => `${k.section}|${fixtureOf(k.state)}`
const depth = (state: string) => state.split(' › ').length
export const showKey = (k: Key) => `${k.section} · ${k.state} · ${k.role} "${k.name}"${k.shortcut ? ` [${k.shortcut}]` : ''}`

/** A key as the ledger file writes it, or the reason it is not one. */
function readKey(raw: unknown): Key | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'not an object'
  const o = raw as Record<string, unknown>
  // A name may be empty: the manifest keys a control with no accessible name (a select with no
  // label) by "", and the ledger must be able to say where such a control went.
  for (const f of KEY_FIELDS) if (typeof o[f] !== 'string' || (!o[f] && f !== 'name')) return `no "${f}"`
  if (o.shortcut !== undefined && typeof o.shortcut !== 'string') return '"shortcut" is not a string'
  const extra = Object.keys(o).filter((f) => ![...KEY_FIELDS, 'shortcut'].includes(f))
  if (extra.length) return `unknown field(s) ${extra.join(', ')} (a key has no count)`
  return { section: o.section as string, state: o.state as string, role: o.role as string, name: o.name as string, shortcut: (o.shortcut as string | undefined) ?? '' }
}

/** An `approved` field as the ledger file writes it, or the reason it is not one. */
function readApproval(raw: unknown, today: string): Approval | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'it must be { "by": "maintainer", "on": "YYYY-MM-DD", "where": "<in words>" }'
  const o = raw as Record<string, unknown>
  if (o.by !== 'maintainer') return '"by" must be "maintainer" (no personal names: the ledger is committed)'
  const on = typeof o.on === 'string' ? o.on : ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(on) ? new Date(`${on}T00:00:00Z`) : null
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== on) return '"on" must be the date of the yes, YYYY-MM-DD'
  if (on > today) return `"on" ${on} is later than today (${today}); a yes is recorded once it is given`
  if (typeof o.where !== 'string' || !o.where.trim()) return '"where" must say where the yes was given, in words'
  return { by: 'maintainer', on, where: o.where }
}

/**
 * The ledger's rows, checked against the manifest: throws naming every bad row (unknown kind, a change
 * its kind does not allow, a removal or merge without a well-formed `approved`, a merge with one source
 * or into a control that keeps its key, stale `from`, duplicate `from`, a `to` outside the census's jobs
 * or spread over two of them, a `to` that is another row's `from`). `today` (YYYY-MM-DD, the real date)
 * bounds `approved.on`.
 */
export function validateLedger(raw: unknown, manifest: Entry[], today = new Date().toISOString().slice(0, 10)): Row[] {
  const errors: string[] = []
  const rows: Row[] = []
  const list = raw && typeof raw === 'object' ? (raw as { rows?: unknown }).rows : undefined
  if (!Array.isArray(list)) throw new Error('census ledger: the file must be an object with a "rows" array')
  const inManifest = new Set(manifest.map(entryKey))
  const countIn = new Map(manifest.map((e) => [entryKey(e), e.count]))
  const jobs = new Set(allJobs().map((j) => `${j.section}|${j.fixture}`))
  const seen = new Set<string>()
  list.forEach((r: unknown, i: number) => {
    const at = `row ${i + 1}`
    if (!r || typeof r !== 'object') return void errors.push(`${at}: not an object`)
    const o = r as Record<string, unknown>
    const from = readKey(o.from)
    if (typeof from === 'string') return void errors.push(`${at}: "from" is not a manifest key (${from})`)
    const where = `${at} (${showKey(from)})`
    let bad = false
    const fail = (why: string) => {
      bad = true
      errors.push(`${where}: ${why}`)
    }
    const kind = o.kind as Kind
    if (!KINDS.includes(kind)) fail(`unknown kind ${JSON.stringify(o.kind)}; the kinds are ${KINDS.join(', ')}`)
    if (typeof o.note !== 'string' || !o.note.trim()) fail('no "note" saying why, in words')
    if (!inManifest.has(entryKey(from))) fail('stale: "from" is not in ui/census/manifest.json (the manifest no longer lists it, or the key is mistyped)')
    if (seen.has(entryKey(from))) fail('a second row for the same "from"; one control has one row')
    seen.add(entryKey(from))
    let approved: Approval | undefined
    if (kind === 'removed' || kind === 'merged') {
      const a = readApproval(o.approved, today)
      if (typeof a === 'string') fail(`a ${kind === 'removed' ? 'removal' : 'merge'} needs "approved", the maintainer's recorded yes: ${a}`)
      else approved = a
    } else if (o.approved !== undefined) fail(`"approved" belongs only on a removal or a merge; a ${kind} row needs none`)
    let to: Key[] | null = null
    if (kind === 'removed') {
      if (o.to !== null) fail('a removal has "to": null')
    } else if (!Array.isArray(o.to) || !o.to.length) {
      fail('"to" must list the key(s) the control went to')
    } else {
      const keys = o.to.map(readKey)
      keys.forEach((k, j) => typeof k === 'string' && fail(`"to" ${j + 1} is not a key (${k})`))
      to = keys.filter((k): k is Key => typeof k !== 'string')
      for (const k of to) {
        if (!jobs.has(jobOf(k))) fail(`"to" ${showKey(k)} is in no census job (section ${k.section}, fixture ${fixtureOf(k.state)})`)
        // One of several controls under one key may stay where it was while the others go: then the key is
        // in its own "to", beside where the others went. Alone, it says nothing went anywhere.
        if (entryKey(k) === entryKey(from) && !(to.length > 1 && (countIn.get(entryKey(from)) ?? 0) >= to.length)) fail('"to" is the "from" itself')
        const same = k.role === from.role && k.name === from.name && k.shortcut === from.shortcut
        if ((kind === 'moved' || kind === 'folded') && !same)
          fail(`a ${kind} control keeps its role, name and shortcut; "to" ${showKey(k)} changes them (that is "renamed")`)
        if (kind === 'folded' && depth(k.state) <= depth(from.state))
          fail(`a folded control goes behind a click: "to" ${showKey(k)} must be in a deeper state than "${from.state}"`)
        if (kind === 'renamed' && same) fail(`"to" ${showKey(k)} has the same role, name and shortcut; that is "moved"`)
        if (kind === 'merged' && inManifest.has(entryKey(k)))
          fail(`"to" ${showKey(k)} is a control the manifest already lists; one merged into a control that keeps its key is a removal of the absorbed control`)
      }
      // Several unnamed controls share one key: a rename of that key must name where EACH went (one
      // "to" per control), or it would call them all renamed while one changed.
      if (kind === 'renamed' && !from.name && (countIn.get(entryKey(from)) ?? 0) > to.length)
        fail(`"from" is ${countIn.get(entryKey(from))} unnamed controls under one key and "to" names ${to.length}; name where each went`)
      if (new Set(to.map(jobOf)).size > 1) fail('"to" spans two census jobs; write one row per job the control went to')
    }
    if (!bad) rows.push({ from, kind, to, note: o.note as string, ...(approved ? { approved } : {}) })
  })
  // A control a row maps away cannot also be where another row's control went: the second control's
  // loss would hide under the first row (a removal's yes would cover a control nobody agreed to lose).
  const froms = new Map(rows.map((r) => [entryKey(r.from), r]))
  for (const r of rows)
    for (const k of r.to ?? []) {
      const other = froms.get(entryKey(k))
      if (other && other !== r) errors.push(`${r.kind} row (${showKey(r.from)}): its "to" ${showKey(k)} is the "from" of a ${other.kind} row; point it at where that control is now`)
    }
  // A merge makes one control of several: every merged target needs at least two sources.
  const sources = new Map<string, number>()
  for (const r of rows) if (r.kind === 'merged') for (const k of r.to!) sources.set(entryKey(k), (sources.get(entryKey(k)) ?? 0) + 1)
  for (const r of rows)
    if (r.kind === 'merged')
      for (const k of r.to!)
        if (sources.get(entryKey(k))! < 2) errors.push(`merged row (${showKey(r.from)}): only one control merges into ${showKey(k)}; one control into one is "renamed" or "moved"`)
  if (errors.length) throw new Error(`census ledger (ui/census/ledger.json) is invalid:\n${errors.map((e) => `  ${e}`).join('\n')}`)
  return rows
}

export function readLedger(manifest: Entry[], today?: string): Row[] {
  return validateLedger(JSON.parse(readFileSync(LEDGER_PATH, 'utf8')), manifest, today)
}

// ── the comparison ───────────────────────────────────────────────────────────────────────────────

export interface Verdict {
  /** Failures, rebase or not: rows that do not hold, jobs the manifest has no entries for. */
  problems: string[]
  /** Unmapped manifest entries the UI lost or holds fewer of, as report lines. A failure, except in
   *  a rebase, which drops or lowers them and counts them. */
  losses: string[]
  /** How many manifest entries `losses` names. */
  lost: number
  /** Reported, never failed: new controls, raised counts, agreed removals and merges. */
  notices: string[]
  /** This shard's entries as `npm run census` writes them (meaningful only when the run passes). */
  manifest: Entry[]
}

/** A state that is entirely missing while a state of the same section is entirely new with the same
 *  controls: a renamed trigger or surface, named as one hint over its MISSING lines. */
function statesRenamed(missing: Entry[], added: Entry[], want: Entry[], got: Entry[]) {
  const group = (es: Entry[]) => {
    const m = new Map<string, Entry[]>()
    for (const e of es) m.set(`${e.section}␟${e.state}`, [...(m.get(`${e.section}␟${e.state}`) ?? []), e])
    return m
  }
  const body = (es: Entry[]) => es.map((e) => `${e.role}|${e.name}|${e.shortcut}|${e.count}`).sort().join('\n')
  const wantStates = group(want)
  const gotStates = group(got)
  const gone = [...group(missing)].filter(([k, es]) => wantStates.get(k)!.length === es.length)
  const fresh = [...group(added)].filter(([k, es]) => gotStates.get(k)!.length === es.length)
  const out: { section: string; from: string; to: string; entries: number }[] = []
  const used = new Set<string>()
  for (const [k, es] of gone) {
    const match = fresh.find(([k2, es2]) => !used.has(k2) && es2[0].section === es[0].section && body(es2) === body(es))
    if (!match) continue
    used.add(match[0])
    out.push({ section: es[0].section, from: k.split('␟')[1], to: match[0].split('␟')[1], entries: es.length })
  }
  return out
}

/**
 * Hold one shard's census (`got`, read from the UI) to the manifest through the ledger.
 *   want     — the manifest entries of this shard's jobs
 *   manifest — the whole manifest (a row may map a control into this shard's jobs from another's)
 *   rows     — the validated ledger
 *   mine     — this shard's jobs, as `section|fixture`
 *   rebase   — a regeneration from scratch: a job with no entries is a new job, not a cut one
 */
export function compareCensus(want: Entry[], got: Entry[], manifest: Entry[], rows: Row[], mine: Set<string>, { rebase = false } = {}): Verdict {
  const supply = new Map(got.map((e) => [entryKey(e), e.count]))
  const wantMap = new Map(want.map((e) => [entryKey(e), e]))
  const countOf = new Map(manifest.map((e) => [entryKey(e), e.count]))
  const mapped = new Map(rows.map((r) => [entryKey(r.from), r]))
  const into = rows.filter((r) => r.to && mine.has(jobOf(r.to[0])))
  const targeted = new Set(into.flatMap((r) => r.to!.map(entryKey)))
  const keyOf = new Map<string, Key>([...want, ...got, ...into.flatMap((r) => r.to!)].map((k) => [entryKey(k), k]))

  // What each UI key must hold: its own manifest count (an unmapped entry), the largest count merged
  // into it, and the counts moved, renamed or folded onto it. A row with several `to` keys is checked
  // after these, against what is left over.
  const own = new Map<string, number>()
  for (const e of want) if (!mapped.has(entryKey(e))) own.set(entryKey(e), e.count)
  const merged = new Map<string, number>()
  const onto = new Map<string, { n: number; rows: Row[] }>()
  const split: Row[] = []
  for (const r of into) {
    const n = countOf.get(entryKey(r.from))!
    if (r.kind === 'merged') for (const k of r.to!.map(entryKey)) merged.set(k, Math.max(merged.get(k) ?? 0, n))
    else if (r.to!.length > 1) split.push(r)
    else {
      const k = entryKey(r.to![0])
      const got = onto.get(k) ?? { n: 0, rows: [] }
      onto.set(k, { n: got.n + n, rows: [...got.rows, r] })
    }
  }

  const show = (k: string, n: number) => `  ${showKey(keyOf.get(k)!)} ×${n}`
  const missing: Entry[] = []
  const lowered: string[] = []
  const short: string[] = []
  const lostTargets: string[] = []
  const left = new Map(supply)
  for (const k of new Set([...own.keys(), ...merged.keys(), ...onto.keys()])) {
    const need = Math.max(own.get(k) ?? 0, merged.get(k) ?? 0) + (onto.get(k)?.n ?? 0)
    const have = supply.get(k) ?? 0
    left.set(k, have - need)
    if (have >= need) continue
    if (have === 0) {
      if (own.has(k)) missing.push(wantMap.get(k)!)
      continue // a row pointing at it is named below
    }
    const parts = [
      ...(own.has(k) ? [`manifest ×${own.get(k)}`] : []),
      ...(merged.has(k) ? [`merged ×${merged.get(k)}`] : []),
      ...(onto.get(k)?.rows ?? []).map((r) => `${r.kind} from ${showKey(r.from)} ×${countOf.get(entryKey(r.from))}`),
    ]
    const line = `${show(k, have)}, needs ×${need} (${parts.join(' + ')})`
    // Only an unmapped entry that no row adds to is a plain loss; a shortfall a row shares is the row's.
    if (parts.length === 1 && own.has(k)) lowered.push(line)
    else short.push(line)
  }
  for (const r of into)
    for (const t of r.to!) if (!supply.get(entryKey(t))) lostTargets.push(`  ${r.kind} ${showKey(r.from)} → ${showKey(t)} (not in the UI)`)
  // A control spread over several places: the places together must hold its count, from what the
  // other demands left (in ledger order, so overlapping spreads should name their places exactly).
  for (const r of split) {
    let n = countOf.get(entryKey(r.from))!
    for (const k of r.to!.map(entryKey)) {
      const take = Math.min(n, Math.max(0, left.get(k) ?? 0))
      left.set(k, (left.get(k) ?? 0) - take)
      n -= take
    }
    if (n > 0 && r.to!.every((t) => supply.get(entryKey(t)))) short.push(`  ${r.kind} ${showKey(r.from)} → ${r.to!.map(showKey).join(' + ')}: ×${n} of ×${countOf.get(entryKey(r.from))} not found`)
  }
  // A removal is of the whole entry: still on screen with fewer is a partial loss nobody agreed to.
  const partial = rows.filter((r) => r.kind === 'removed' && wantMap.has(entryKey(r.from)) && (supply.get(entryKey(r.from)) ?? 0) > 0 && supply.get(entryKey(r.from))! < wantMap.get(entryKey(r.from))!.count)

  const added = got.filter((e) => !wantMap.has(entryKey(e)) && !targeted.has(entryKey(e)))
  const losses: string[] = []
  if (missing.length || lowered.length) {
    const renamed = statesRenamed(missing, added, want, got)
    losses.push(
      `MISSING — in the manifest, not in the UI or with fewer than it lists, and no ledger row maps it (${missing.length + lowered.length}).`,
      `A control the operator has lost: put it back, or record where it went with a row in ui/census/ledger.json`,
      `(a removal only with the maintainer's recorded yes). Regenerating the manifest does not remove it.`,
      ...missing.map((e) => show(entryKey(e), e.count)),
      ...lowered,
      ...renamed.map((r) => `  (hint: ${r.section} · "${r.from}" reads as renamed to "${r.to}"; its ${r.entries} entries each need a "renamed" row)`),
    )
  }
  const problems: string[] = []
  const empty = [...mine].filter((j) => !want.some((e) => `${e.section}|${fixtureOf(e.state)}` === j))
  if (empty.length && !rebase)
    problems.push(
      `NO MANIFEST ENTRIES for ${empty.length} job(s) this shard runs: the manifest was cut (a partial regeneration) or the job is new.`,
      `Restore ui/census/manifest.json from git; a new job enters by a rebase (src/census/census.ledger.ts says how).`,
      ...empty.map((j) => `  ${j.replace('|', ' in the ')} fixture`),
    )
  if (lostTargets.length) problems.push(`LEDGER TARGET MISSING — a row points at a control the UI does not have (${lostTargets.length}):`, ...lostTargets)
  if (short.length)
    problems.push(`COUNT SHORT — fewer than the manifest and the ledger account for together: a control lost from a row or a route (${short.length}):`, ...short)
  if (partial.length)
    problems.push(
      `PARTIAL REMOVAL — a removed control is still on screen with fewer than the manifest lists (${partial.length}); the removal covers the whole entry,`,
      `so what is left needs a row of its own and what went needs its own yes:`,
      ...partial.map((r) => `${show(entryKey(r.from), supply.get(entryKey(r.from))!)} (manifest ×${wantMap.get(entryKey(r.from))!.count})`),
    )

  const notices: string[] = []
  if (added.length) notices.push(`NEW — in the UI, not in the manifest (${added.length}); \`npm run census\` adds them:`, ...added.map((e) => show(entryKey(e), e.count)))
  const more = want.filter((e) => own.has(entryKey(e)) && !targeted.has(entryKey(e)) && (supply.get(entryKey(e)) ?? 0) > e.count)
  if (more.length) notices.push(`COUNT RAISED (${more.length}); \`npm run census\` records the new counts:`, ...more.map((e) => `${show(entryKey(e), supply.get(entryKey(e))!)} (manifest ×${e.count})`))
  const agreed = rows.filter((r) => (r.kind === 'removed' && wantMap.has(entryKey(r.from))) || (r.kind === 'merged' && into.includes(r)))
  if (agreed.length)
    notices.push(
      `AGREED REMOVALS AND MERGES (${agreed.length}):`,
      ...agreed.map((r) => `  ${r.kind} ${showKey(r.from)}${r.to ? ` → ${r.to.map(showKey).join(' + ')}` : ''} — yes from the maintainer on ${r.approved!.on} (${r.approved!.where})`),
    )
  const renames = into.filter((r) => r.kind === 'renamed')
  if (renames.length) notices.push(`RENAMED (${renames.length}):`, ...renames.map((r) => `  ${showKey(r.from)} → ${r.to!.map(showKey).join(' + ')}`))
  const still = rows.filter((r) => wantMap.has(entryKey(r.from)) && supply.has(entryKey(r.from)) && !partial.includes(r))
  if (still.length) notices.push(`MAPPED BUT STILL SHOWN — a ledger row maps these, yet the UI still has them (${still.length}):`, ...still.map((r) => `  ${r.kind} ${showKey(r.from)}`))

  // The manifest `npm run census` writes: entries a row maps or points at stay as they were (the row
  // keeps its anchor and its counts), every other entry takes the UI's count (a lost one is dropped,
  // which only a rebase lets through), and new controls join.
  const next: Entry[] = []
  for (const e of want) {
    const k = entryKey(e)
    if (mapped.has(k) || targeted.has(k)) next.push(e)
    else if (supply.has(k)) next.push({ ...e, count: supply.get(k)! })
  }
  next.push(...added)
  return { problems, losses, lost: missing.length + lowered.length, notices, manifest: next }
}
