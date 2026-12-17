// FINDING A COUNTRY TO WATCH: what the watch list's country pickers (the Settings manager's add row,
// the Needed board's Countries chip) find for what the operator types — a name or part of one
// ("Kosovo"), a prefix ("Z6") or a DXCC number ("522") — and the one name a pick is saved as.
//
// A watch entry for a country matches a station by its entity's NAME, whole (watchlist.ts
// `entryNames`, and the station's own matcher), so the name saved must be the country file's own:
// "Kosovo" or "Z6" typed into a plain box was saved and never matched anything. Every name offered
// here is one the station's table holds, so nothing else can be saved.
//
// The table is the station's (`getDxccEntities`, the Logbook picker's), current entities only: a
// deleted one is never heard. Beside it, every name the station can place a call in
// (`getDxccEntityContinents`, the country file's whole list), which adds the six areas the country
// file keeps apart from their DXCC entity (Sicily, Shetland…): a decode from IT9 is "Sicily", so an
// entry saved as "Sicily" does match, and is not one to flag. The pickers offer DXCC entities only. Names and numbers search through the Logbook picker's own rules
// (`findEntities`); a prefix asks the station where it places a call that starts so
// (`resolveEntity`), the way it places a decode. Names and numbers are data, the same in every
// language.

import { useEffect, useState } from 'react'
import { getDxccEntities, getDxccEntityContinents, resolveEntity } from '../api'
import type { DxccEntityOption } from '../types'
import { findEntities } from './dxccPick'

/** How many entities a picker offers for one search. */
export const COUNTRY_PICK_LIMIT = 8

/** What the pickers read from the station: the current DXCC entities they offer, and every entity name
 *  a station can be placed in (upper case), which a saved entry is checked against. */
export interface CountryTable {
  entities: DxccEntityOption[]
  names: ReadonlySet<string>
}

let loading: Promise<CountryTable> | null = null

/** Ask the station, a throw on the way as a refusal. */
function ask<T>(read: () => Promise<T>): Promise<T> {
  try {
    return read()
  } catch (e) {
    return Promise.reject(e)
  }
}

/** The station's table, read once and kept. A failed read is not kept, so the next picker to open asks
 *  again; either half failing fails the whole, so an entry is never checked against half a list. */
export function countryTable(): Promise<CountryTable> {
  if (!loading) {
    loading = Promise.all([ask(() => getDxccEntities()), ask(() => getDxccEntityContinents())]).then(([all, placed]) => {
      if (!Array.isArray(all) || !Array.isArray(placed)) throw new Error('the station sent no country table')
      const entities = all.filter((e) => !e.deleted)
      const names = new Set([...entities.map((e) => e.name), ...placed.map(([name]) => name)].map((n) => n.toUpperCase()))
      return { entities, names }
    })
    loading.catch(() => {
      loading = null
    })
  }
  return loading
}

/** Forget the kept table (tests). */
export function resetCountryTable(): void {
  loading = null
}

/** The station's table, for a picker: `null` while it is read, `'unavailable'` when the station could
 *  not say. `enabled` false reads nothing yet. */
export function useCountryTable(enabled = true): CountryTable | 'unavailable' | null {
  const [all, setAll] = useState<CountryTable | 'unavailable' | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    countryTable().then(
      (list) => live && setAll(list),
      () => live && setAll('unavailable'),
    )
    return () => {
      live = false
    }
  }, [enabled])
  return all
}

/** The entity a saved or typed value names exactly (case and outer spaces aside, as the matchers
 *  compare), or null. */
export function entityNamed(all: readonly DxccEntityOption[], value: string): DxccEntityOption | null {
  const v = value.trim().toUpperCase()
  if (!v) return null
  return all.find((e) => e.name.toUpperCase() === v) ?? null
}

/** Whether a saved value names a place the station can put a call in (case and outer spaces aside, as
 *  the matchers compare): an entry for which this is false never matches a station. */
export function namesAPlace(table: CountryTable, value: string): boolean {
  return table.names.has(value.trim().toUpperCase())
}

/** Whether a search reads as a prefix: one or two letters ("VK", "G"), or up to four letters and
 *  digits with a digit among them ("Z6", "VP8", "3Y0"). A word like "Chad" is a name, never asked
 *  about as a call, so it is not placed in Canada. All digits is a DXCC number. */
export function looksLikePrefix(query: string): boolean {
  const q = query.trim().toUpperCase()
  if (!/^[A-Z0-9]{1,4}$/.test(q) || /^\d+$/.test(q)) return false
  return q.length <= 2 || /\d/.test(q)
}

/** The entities a search finds, best first: the one a prefix places (when the search reads as one),
 *  then the names and numbers the Logbook picker's rules find. Each once. */
export function rankCountries(
  all: readonly DxccEntityOption[],
  query: string,
  byPrefix: string | null,
  limit = COUNTRY_PICK_LIMIT,
): DxccEntityOption[] {
  if (!query.trim()) return []
  const out: DxccEntityOption[] = []
  const placed = byPrefix ? entityNamed(all, byPrefix) : null
  if (placed) out.push(placed)
  for (const e of findEntities(all, query, limit).found) if (e !== placed) out.push(e)
  return out.slice(0, limit)
}

/** What a picker offers for `query`, as the operator types: `found` follows the latest search only
 *  (an earlier prefix answer arriving late is dropped). */
export function useCountrySearch(
  all: readonly DxccEntityOption[] | null,
  query: string,
): DxccEntityOption[] {
  const [prefix, setPrefix] = useState<{ query: string; entity: string | null }>({ query: '', entity: null })
  const q = query.trim()
  useEffect(() => {
    if (!all || !looksLikePrefix(q)) return
    let live = true
    let asked: Promise<string | null>
    try {
      asked = resolveEntity(q.toUpperCase())
    } catch {
      return
    }
    asked.then(
      (entity) => live && setPrefix({ query: q, entity }),
      () => {},
    )
    return () => {
      live = false
    }
  }, [all, q])
  if (!all) return []
  return rankCountries(all, q, prefix.query === q ? prefix.entity : null)
}
