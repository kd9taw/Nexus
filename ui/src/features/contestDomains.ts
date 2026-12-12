// ---------------------------------------------------------------------------
// THE DOMAIN REGISTRY — legal values and their grouping, by `Domain::id`.
//
// Two surfaces read it and neither may re-derive the other's answer:
//
//   • the ENTRY STRIP's while-typing verdict, which must cost ZERO IPC. It runs on
//     every keystroke, and the snapshot already carries the whole log; shipping 85
//     section codes on every 300 ms poll to answer a question a static table answers
//     is a cost with no buyer. The DTO carries the domain ID; the values are here.
//   • the MULTIPLIER BOARD's cell universe — which values exist to be coloured in,
//     and how they group into blocks.
//
// THE LISTS ARE THE STATION'S. Every list a contest declares in the rules file (a county list,
// a W/VE list, its board's blocks, the spellings that count as one multiplier) is read ONCE at
// launch (`features/contestTable`, `contest_domains`), so the verdict still costs no call. Only
// the section universe is this build's own, below. A domain the station has not answered for is
// not an error: the strip falls back to "required means non-empty" (never an approximated
// verdict) and a board renders what has been worked.
//
// ⚠️ EVERY VALUE HERE IS AN INVARIANT TECHNICAL TOKEN — a section code, a county
// abbreviation. Codes are never translated and never locale-formatted. The `name` beside
// a code is prose (it reaches a tooltip) and is the ONE thing here a catalog could ever
// own; it is not one today, exactly as the shipped sections board has always had it.
//
// The section universe itself is `arrlSections.ts`, unchanged — this module names it
// under the id Rust knows it by, so the two surfaces agree about which domain is which.
// (Rust derives `fd_sections` and `arrl_sections` from the rules file's section list; no rules
// file may declare either.)
// ---------------------------------------------------------------------------

import { ARRL_SECTIONS_BY_DIVISION, ARRL_SECTION_TOTAL } from './arrlSections'
import { contestDomainList, type ContestDomainList } from './contestTable'

/** One cell of a board / one legal value of a slot. */
export interface DomainValue {
  code: string
  /** The full name, for a tooltip. Prose; the CODE is the invariant token. */
  name: string
}

/** A named group of values — one visual block on a board (an ARRL division). */
export interface DomainGroup {
  label: string
  values: DomainValue[]
}

export interface ContestDomain {
  /** Membership, uppercased — the while-typing verdict. */
  codes: Set<string>
  /** The board's blocks, in display order. */
  groups: DomainGroup[]
  /** How many values the list holds: the board's "N of TOTAL" denominator, less the codes that
   *  count as another ([`multTotal`]). */
  total: number
  /** Codes that are ONE multiplier with another code of this list, `code → the code it counts
   *  as` ([`multCode`]). Absent for every list that names each place once. */
  same?: Record<string, string>
}

/**
 * ⚠️ **`fd_sections` is the ARRL/RAC section list AS THE UI HAS ALWAYS HELD IT** —
 * the 85 codes of `arrlSections.ts`, grouped by division.
 *
 * Rust's `fd_sections` domain is those 85 **plus `MX` and `DX`** (Winter Field Day's
 * "Location Identifier" rule). The divergence predates this module: the shipped strip
 * validated against exactly this set, so a strip that suddenly accepted `DX` would be a
 * behaviour change in a batch whose whole contract is that Field Day behaviour does not
 * move. The two are reconciled where the section universe is, not here.
 */
const FD_SECTIONS: ContestDomain = {
  codes: new Set(ARRL_SECTIONS_BY_DIVISION.flatMap((d) => d.sections).map((s) => s.code)),
  groups: ARRL_SECTIONS_BY_DIVISION.map((d) => ({
    label: d.division,
    values: d.sections.map((s) => ({ code: s.code, name: s.name })),
  })),
  total: ARRL_SECTION_TOTAL,
}

/** The two section universes, under the ids Rust knows them by. */
const SECTIONS: Record<string, ContestDomain> = {
  fd_sections: FD_SECTIONS,
  // The plain 85-section universe under its own Rust id, same table.
  arrl_sections: FD_SECTIONS,
}

/** Each served list, built once per answer the station gives (the keystroke reads the built one). */
const built = new WeakMap<ContestDomainList, ContestDomain>()

function build(list: ContestDomainList): ContestDomain {
  const groups = list.groups.map((g) => ({ label: g.label, values: g.values.map((v) => ({ code: v.code, name: v.name })) }))
  const codes = new Set(groups.flatMap((g) => g.values.map((v) => v.code)))
  const same = Object.keys(list.same).length > 0 ? { ...list.same } : undefined
  return { codes, groups, total: codes.size, ...(same ? { same } : {}) }
}

/** The domain behind an id, or `undefined` when the station has served no value set for it. */
export function contestDomain(id: string | undefined): ContestDomain | undefined {
  if (!id) return undefined
  if (Object.prototype.hasOwnProperty.call(SECTIONS, id)) return SECTIONS[id]
  const list = contestDomainList(id)
  if (!list) return undefined
  let d = built.get(list)
  if (!d) {
    d = build(list)
    built.set(list, d)
  }
  return d
}

/** The multiplier a value of `domain` counts as, upper-cased: itself, or the other spelling of the
 *  same place it is one multiplier with ([`ContestDomain.same`]) — what a board lights it as. */
export function multCode(domain: ContestDomain | undefined, value: string): string {
  const code = value.trim().toUpperCase()
  return domain?.same?.[code] ?? code
}

/** How many multipliers a board over `domain` can light: its values, a place listed under two
 *  spellings counted once. */
export function multTotal(domain: ContestDomain): number {
  return domain.total - Object.keys(domain.same ?? {}).length
}

/**
 * Is `value` a legal member of `domainId`?
 *
 * `true` for an unknown domain — an absent value set is not evidence that a value is
 * wrong, and the hard gate is the engine's, at log time. Refusing what we cannot check
 * would block a legal contact; the strip's job here is to catch a typo, not to be the
 * authority.
 */
export function inDomain(domainId: string | undefined, value: string): boolean {
  const d = contestDomain(domainId)
  return d ? d.codes.has(value.trim().toUpperCase()) : true
}

/** A value's name, folded for matching: upper-case, and without the punctuation and
 *  spacing an operator will not type ("St. Clair" → "STCLAIR", "Jo Daviess" → "JODAVIESS",
 *  which is also how the ILQP chart itself writes it). */
const nameKey = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * ⭐ **What the operator might mean by what they have typed so far** — the type-ahead
 * behind an exchange box, over every universe the slot draws on.
 *
 * A county exchange is four letters an operator has to know (`JODA`, `SCLA`, `MCDN`), and
 * the name is the part they actually know. So a code prefix and a name prefix both match,
 * in that order: `CO` offers COOK and COLE before Coles-by-name, and `Cook` offers COOK.
 * A name that merely CONTAINS the text is offered last, because `SALINE` is a real answer
 * to "lin" and a poor one to "SA".
 *
 * Empty for an empty box (a list of 102 counties is not a suggestion) and for a domain
 * this build carries no table for — never a guess.
 *
 * `inside: false` leaves the names that merely contain the text out. The verdict line under a
 * box offers only what a name or a prefix matches: "IL" is inside Hamilton and Will, and a
 * station that sent IL meant neither.
 */
export function domainSuggestions(
  domainIds: string[] | undefined,
  typed: string,
  limit = 6,
  inside = true,
): DomainValue[] {
  const q = typed.trim().toUpperCase()
  if (q === '' || !domainIds?.length) return []
  const qk = nameKey(q)
  const seen = new Set<string>()
  const out: DomainValue[] = []
  const take = (pick: (v: DomainValue) => boolean) => {
    for (const id of domainIds) {
      for (const g of contestDomain(id)?.groups ?? []) {
        for (const v of g.values) {
          if (out.length >= limit) return
          if (seen.has(v.code) || !pick(v)) continue
          seen.add(v.code)
          out.push(v)
        }
      }
    }
  }
  take((v) => v.code.startsWith(q))
  take((v) => nameKey(v.name).startsWith(qk))
  if (inside) take((v) => nameKey(v.name).includes(qk))
  return out
}

/**
 * ⭐ **The CODE the operator means by `typed`, when exactly one value can be meant** —
 * `Cook` → `COOK` — and `undefined` whenever more than one can, so nothing is ever
 * guessed onto the air.
 *
 * A value that is already a code is returned as itself (upper-cased), so this is safe to
 * run over a box holding `COOK` as well as one holding `cook county`. Otherwise the name
 * must match **in full**, punctuation and spacing aside.
 *
 * ⚠️ **A PREFIX is not enough, and the reason is ARRL's section list.** An earlier
 * version accepted an unambiguous name prefix, which reads as generous and is not:
 * several sections cover one state, and `New York` is a prefix of exactly one of the
 * four names that cover New York ("New York City-Long Island"), so it resolved to `NLI`
 * — a plausible code for a state the operator did not name. A resolver that picks one of
 * several is worse than one that refuses, because the refusal is visible and the pick is
 * not. What replaces the convenience is [`domainSuggestions`], which offers all four
 * while they type.
 *
 * Two values sharing a name are likewise several, and resolve to nothing — unless they are one
 * place's two spellings ([`ContestDomain.same`]): ILQP lists `PE` and `PEI`, both Prince Edward
 * Island, and the name resolves to `PEI`, the spelling the province counts as.
 */
export function resolveDomainValue(
  domainIds: string[] | undefined,
  typed: string,
): string | undefined {
  const q = typed.trim().toUpperCase()
  if (q === '' || !domainIds?.length) return undefined
  // Each value with the list it is in, which says what it counts as.
  const values: { id: string; value: DomainValue }[] = []
  for (const id of domainIds) {
    for (const g of contestDomain(id)?.groups ?? []) values.push(...g.values.map((value) => ({ id, value })))
  }
  if (values.some(({ value }) => value.code === q)) return q
  const qk = nameKey(q)
  const named = values.filter(({ value }) => nameKey(value.name) === qk)
  if (named.length === 1) return named[0].value.code
  // Several named so are one answer only when they are one place's spellings in one list: the
  // spelling it counts as.
  const counts = ({ id, value }: (typeof values)[number]) => `${id} ${multCode(contestDomain(id), value.code)}`
  return named.length > 1 && new Set(named.map(counts)).size === 1
    ? multCode(contestDomain(named[0].id), named[0].value.code)
    : undefined
}
