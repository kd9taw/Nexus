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
//   · A control in the UI that the manifest does not list, and that no row points at, is NEW: allowed,
//     reported on every run, and written into the manifest by the next `npm run census`.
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
// census job (one section in one fixture). The kinds:
//   · moved — the same control, somewhere else (another surface, another place, the same name). The
//     `to` entries together must hold at least the `from` entry's count, on top of anything else the
//     manifest or another row needs of them.
//   · renamed — the same control under a new name or role; counted like moved.
//   · folded — the same control, now behind a click (a menu, a disclosure, a fold): `to` is its key on
//     the surface that click opens; counted like moved.
//   · merged — several controls became one: one row per old control, all pointing at the same `to`.
//     Each `to` entry must be present with at least the largest count merged into it (two rows of
//     three chips merged into one row of three need three), on top of what moved/renamed/folded rows
//     add to it; it need not hold the sum.
//   · removed — the control is gone. `to` is null, and the row must carry `approved`: a string that
//     records the maintainer's yes (who, when, where it was given). A removal without it fails, and so
//     does any removal the maintainer has not agreed to: the field records a yes, it never stands in
//     for one.
// The ledger is checked when it is read: an unknown kind, a removal without `approved`, a row whose
// `from` is not in the manifest (stale: the manifest no longer lists that control, or the key was
// mistyped), two rows with the same `from`, or a `to` outside the census's jobs fails every shard and
// the manifest's own test.
//
// The manifest keeps mapped entries: `npm run census` writes every entry a row maps (and every entry a
// row points at) exactly as it was, so a row's `from` never goes stale by regenerating. Only a change in
// how the census itself reads the UI (its normalising, its walk) is regenerated from scratch, with
// NEXUS_CENSUS_REBASE=1, which writes exactly what the UI shows and ignores the ledger; re-key or drop
// the rows it strands in the same commit.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { allJobs, entryKey, fixtureOf, type Entry } from './census.plan'

export const LEDGER_PATH = resolve(process.cwd(), 'census/ledger.json')

export const KINDS = ['moved', 'renamed', 'merged', 'folded', 'removed'] as const
export type Kind = (typeof KINDS)[number]
/** A manifest entry's identity: the fields `entryKey` joins. */
export type Key = Omit<Entry, 'count'>
export interface Row {
  from: Key
  kind: Kind
  /** Where it went; null for a removal. */
  to: Key[] | null
  note: string
  /** For a removal only: the maintainer's recorded yes. */
  approved?: string
}

const KEY_FIELDS = ['section', 'state', 'role', 'name'] as const
const jobOf = (k: Key) => `${k.section}|${fixtureOf(k.state)}`
export const showKey = (k: Key) => `${k.section} · ${k.state} · ${k.role} "${k.name}"${k.shortcut ? ` [${k.shortcut}]` : ''}`

/** A key as the ledger file writes it, or the reason it is not one. */
function readKey(raw: unknown): Key | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'not an object'
  const o = raw as Record<string, unknown>
  for (const f of KEY_FIELDS) if (typeof o[f] !== 'string' || !o[f]) return `no "${f}"`
  if (o.shortcut !== undefined && typeof o.shortcut !== 'string') return '"shortcut" is not a string'
  const extra = Object.keys(o).filter((f) => ![...KEY_FIELDS, 'shortcut'].includes(f))
  if (extra.length) return `unknown field(s) ${extra.join(', ')} (a key has no count)`
  return { section: o.section as string, state: o.state as string, role: o.role as string, name: o.name as string, shortcut: (o.shortcut as string | undefined) ?? '' }
}

/**
 * The ledger's rows, checked against the manifest: throws naming every bad row (unknown kind, removal
 * without `approved`, stale `from`, duplicate `from`, a `to` outside the census's jobs or spread over
 * two of them).
 */
export function validateLedger(raw: unknown, manifest: Entry[]): Row[] {
  const errors: string[] = []
  const rows: Row[] = []
  const list = raw && typeof raw === 'object' ? (raw as { rows?: unknown }).rows : undefined
  if (!Array.isArray(list)) throw new Error('census ledger: the file must be an object with a "rows" array')
  const inManifest = new Set(manifest.map(entryKey))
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
    if (!KINDS.includes(o.kind as Kind)) fail(`unknown kind ${JSON.stringify(o.kind)}; the kinds are ${KINDS.join(', ')}`)
    if (typeof o.note !== 'string' || !o.note.trim()) fail('no "note" saying why, in words')
    if (!inManifest.has(entryKey(from))) fail('stale: "from" is not in ui/census/manifest.json (the manifest no longer lists it, or the key is mistyped)')
    if (seen.has(entryKey(from))) fail('a second row for the same "from"; one control has one row')
    seen.add(entryKey(from))
    let to: Key[] | null = null
    if (o.kind === 'removed') {
      if (typeof o.approved !== 'string' || !o.approved.trim()) fail('a removal needs "approved": the maintainer\'s recorded yes')
      if (o.to !== null) fail('a removal has "to": null')
    } else if (!Array.isArray(o.to) || !o.to.length) {
      fail('"to" must list the key(s) the control went to')
    } else {
      const keys = o.to.map(readKey)
      keys.forEach((k, j) => typeof k === 'string' && fail(`"to" ${j + 1} is not a key (${k})`))
      to = keys.filter((k): k is Key => typeof k !== 'string')
      for (const k of to) {
        if (!jobs.has(jobOf(k))) fail(`"to" ${showKey(k)} is in no census job (section ${k.section}, fixture ${fixtureOf(k.state)})`)
        if (entryKey(k) === entryKey(from)) fail('"to" is the "from" itself')
      }
      if (new Set(to.map(jobOf)).size > 1) fail('"to" spans two census jobs; write one row per job the control went to')
    }
    if (!bad) rows.push({ from, kind: o.kind as Kind, to, note: o.note as string, ...(o.approved !== undefined ? { approved: o.approved as string } : {}) })
  })
  if (errors.length) throw new Error(`census ledger (ui/census/ledger.json) is invalid:\n${errors.map((e) => `  ${e}`).join('\n')}`)
  return rows
}

export function readLedger(manifest: Entry[]): Row[] {
  return validateLedger(JSON.parse(readFileSync(LEDGER_PATH, 'utf8')), manifest)
}

// ── the comparison ───────────────────────────────────────────────────────────────────────────────

export interface Verdict {
  /** Failures: each line names the control and what to do. Empty when the UI meets the contract. */
  problems: string[]
  /** Reported, never failed: new controls, raised counts, rows whose old control is still on screen. */
  notices: string[]
  /** This shard's entries as `npm run census` writes them (meaningful only when `problems` is empty). */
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
 */
export function compareCensus(want: Entry[], got: Entry[], manifest: Entry[], rows: Row[], mine: Set<string>): Verdict {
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
    short.push(`${show(k, have)}, needs ×${need} (${parts.join(' + ')})`)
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

  const added = got.filter((e) => !wantMap.has(entryKey(e)) && !targeted.has(entryKey(e)))
  const problems: string[] = []
  if (missing.length) {
    const renamed = statesRenamed(missing, added, want, got)
    problems.push(
      `MISSING — in the manifest, not in the UI, and no ledger row maps it (${missing.length}). A control the operator has`,
      `lost: put it back, or record where it went with a row in ui/census/ledger.json (a removal only with the`,
      `maintainer's recorded yes). Regenerating the manifest does not remove it.`,
      ...missing.map((e) => show(entryKey(e), e.count)),
      ...renamed.map((r) => `  (hint: ${r.section} · "${r.from}" reads as renamed to "${r.to}"; its ${r.entries} entries each need a "renamed" row)`),
    )
  }
  if (lostTargets.length) problems.push(`LEDGER TARGET MISSING — a row points at a control the UI does not have (${lostTargets.length}):`, ...lostTargets)
  if (short.length)
    problems.push(`COUNT SHORT — present, but fewer than the manifest and the ledger account for: a control lost from a row or a route (${short.length}):`, ...short)

  const notices: string[] = []
  if (added.length) notices.push(`NEW — in the UI, not in the manifest (${added.length}); \`npm run census\` adds them:`, ...added.map((e) => show(entryKey(e), e.count)))
  const more = want.filter((e) => own.has(entryKey(e)) && !targeted.has(entryKey(e)) && (supply.get(entryKey(e)) ?? 0) > e.count)
  if (more.length) notices.push(`COUNT RAISED (${more.length}); \`npm run census\` records the new counts:`, ...more.map((e) => `${show(entryKey(e), supply.get(entryKey(e))!)} (manifest ×${e.count})`))
  const still = rows.filter((r) => wantMap.has(entryKey(r.from)) && supply.has(entryKey(r.from)))
  if (still.length) notices.push(`MAPPED BUT STILL SHOWN — a ledger row maps these, yet the UI still has them (${still.length}):`, ...still.map((r) => `  ${r.kind} ${showKey(r.from)}`))

  // The manifest `npm run census` writes: entries a row maps or points at stay as they were (the row
  // keeps its anchor and its counts), every other entry takes the UI's count, and new controls join.
  const next: Entry[] = []
  for (const e of want) next.push(mapped.has(entryKey(e)) || targeted.has(entryKey(e)) ? e : { ...e, count: supply.get(entryKey(e)) ?? e.count })
  next.push(...added)
  return { problems, notices, manifest: next }
}
