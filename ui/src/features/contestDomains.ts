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
// A domain with no entry here is not an error: the strip falls back to "required means
// non-empty" (never an approximated verdict) and a board renders what has been worked.
// That is the honest behaviour for a county list this build does not carry yet.
//
// ⚠️ EVERY VALUE HERE IS AN INVARIANT TECHNICAL TOKEN — a section code, a county
// abbreviation. Codes are never translated and never locale-formatted. The `name` beside
// a code is prose (it reaches a tooltip) and is the ONE thing here a catalog could ever
// own; it is not one today, exactly as the shipped sections board has always had it.
//
// The section universe itself is `arrlSections.ts`, unchanged — this module names it
// under the id Rust knows it by, so the two surfaces agree about which domain is which.
// ---------------------------------------------------------------------------

import { ARRL_SECTIONS_BY_DIVISION, ARRL_SECTION_TOTAL } from './arrlSections'
import { ARRL_RTTY_US_QTH, ARRL_RTTY_VE_QTH } from './arrlRttyQth'
import { ARRL10_US_QTH, ARRL10_VE_QTH, ARRL10_XE_QTH } from './arrl10Qth'
import { CQWW_RTTY_US_QTH, CQWW_RTTY_VE_QTH } from './cqwwRttyQth'
import { ILQP_COUNTIES, ILQP_MULTS } from './ilqpQth'
import { NYQP_COUNTIES, NYQP_MULTS } from './nyqpQth'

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

/** CQ WW RTTY's W/VE QTHs — its QTH multiplier's universe, grouped by call prefix (a token,
 *  never translated). The list is a guarded mirror of the seed (see `cqwwRttyQth.ts`). */
const CQWW_RTTY_QTH: ContestDomain = {
  codes: new Set([...CQWW_RTTY_US_QTH, ...CQWW_RTTY_VE_QTH].map((q) => q.code)),
  groups: [
    { label: 'W', values: CQWW_RTTY_US_QTH },
    { label: 'VE', values: CQWW_RTTY_VE_QTH },
  ],
  total: CQWW_RTTY_US_QTH.length + CQWW_RTTY_VE_QTH.length,
}

/** The ARRL RTTY Roundup's W/VE multipliers — its state/province board's universe, grouped the
 *  same way. A guarded mirror of the seed (see `arrlRttyQth.ts`). */
const ARRL_RTTY_QTH: ContestDomain = {
  codes: new Set([...ARRL_RTTY_US_QTH, ...ARRL_RTTY_VE_QTH].map((q) => q.code)),
  groups: [
    { label: 'W', values: ARRL_RTTY_US_QTH },
    { label: 'VE', values: ARRL_RTTY_VE_QTH },
  ],
  total: ARRL_RTTY_US_QTH.length + ARRL_RTTY_VE_QTH.length,
}

/** The ARRL 10-Meter Contest's state, province and Mexican state multipliers, grouped by country.
 *  A guarded mirror of the seed (see `arrl10Qth.ts`). */
const ARRL10_QTH: ContestDomain = {
  codes: new Set([...ARRL10_US_QTH, ...ARRL10_VE_QTH, ...ARRL10_XE_QTH].map((q) => q.code)),
  groups: [
    { label: 'W', values: ARRL10_US_QTH },
    { label: 'VE', values: ARRL10_VE_QTH },
    { label: 'XE', values: ARRL10_XE_QTH },
  ],
  total: ARRL10_US_QTH.length + ARRL10_VE_QTH.length + ARRL10_XE_QTH.length,
}

/** ⭐ The Illinois QSO Party's 102 counties — the sponsor's own chart, mirrored in
 *  `ilqpQth.ts`. One block: the chart is alphabetical and has no grouping of its own, and
 *  inventing one (by region, by call area) would be this build's grouping shown as the
 *  sponsor's. */
const IL_COUNTIES: ContestDomain = {
  codes: new Set(ILQP_COUNTIES.map((c) => c.code)),
  groups: [{ label: 'IL', values: ILQP_COUNTIES }],
  total: ILQP_COUNTIES.length,
}

/** The Canadian half of `il_mults`, by code — the sponsor's own NF/LAB/PEI spellings
 *  beside the modern NL/PE, since it publishes no exchange code list. Listed rather than
 *  derived: every rule that could separate these from a US state (two letters, a set of
 *  prefixes) is a rule that would silently move one the day a code changes. */
const VE_CODES = new Set([
  'NL', 'NF', 'LAB', 'PE', 'PEI', 'NS', 'NB', 'QC', 'ON', 'MB', 'SK', 'AB', 'BC', 'NT', 'NU', 'YT',
])

/** ⭐ ONE PROVINCE, TWO SPELLINGS: Canada Post's NL and PE count as the sponsor's NF and PEI. Its
 *  records table spells them so, and a VE station may send either, but *"VE provinces"* count
 *  once each. A MIRROR of `SAME_PROVINCE` in tempo-core's `contest/scoring.rs`, which scores by
 *  it; a test there reads this table. */
const IL_MULTS_SAME: Record<string, string> = { NL: 'NF', PE: 'PEI' }

/** What a station outside Illinois sends — the states and DC, then the Canadian codes.
 *  The two block labels are call-area TOKENS, never translated, the same convention the
 *  CQ WW RTTY board uses. */
const IL_MULTS: ContestDomain = {
  codes: new Set(ILQP_MULTS.map((c) => c.code)),
  groups: [
    { label: 'W', values: ILQP_MULTS.filter((c) => !VE_CODES.has(c.code)) },
    { label: 'VE', values: ILQP_MULTS.filter((c) => VE_CODES.has(c.code)) },
  ],
  total: ILQP_MULTS.length,
  same: IL_MULTS_SAME,
}

/** ⭐ The New York QSO Party's 62 counties — the sponsor's own list, mirrored in
 *  `nyqpQth.ts`. One block, for the ILQP chart's reason: the list is alphabetical and has
 *  no grouping of its own. */
const NY_COUNTIES: ContestDomain = {
  codes: new Set(NYQP_COUNTIES.map((c) => c.code)),
  groups: [{ label: 'NY', values: NYQP_COUNTIES }],
  total: NYQP_COUNTIES.length,
}

/** What a station outside New York sends — the 49 other states, then the 13 provinces, in
 *  the same call-area blocks as the Illinois list. */
const NY_MULTS: ContestDomain = {
  codes: new Set(NYQP_MULTS.map((c) => c.code)),
  groups: [
    { label: 'W', values: NYQP_MULTS.filter((c) => !VE_CODES.has(c.code)) },
    { label: 'VE', values: NYQP_MULTS.filter((c) => VE_CODES.has(c.code)) },
  ],
  total: NYQP_MULTS.length,
}

const DOMAINS: Record<string, ContestDomain> = {
  fd_sections: FD_SECTIONS,
  // The plain 85-section universe under its own Rust id, same table.
  arrl_sections: FD_SECTIONS,
  cqww_rtty_qth: CQWW_RTTY_QTH,
  arrl_rtty_qth: ARRL_RTTY_QTH,
  arrl10_qth: ARRL10_QTH,
  il_counties: IL_COUNTIES,
  il_mults: IL_MULTS,
  ny_counties: NY_COUNTIES,
  ny_mults: NY_MULTS,
}

/** The domain behind an id, or `undefined` when this build carries no value set for it. */
export function contestDomain(id: string | undefined): ContestDomain | undefined {
  return id ? DOMAINS[id] : undefined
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
